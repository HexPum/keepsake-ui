# Build plan: Frames

Status: approved for implementation. Contracts in sections 3 to 5 are frozen:
implementers follow them, and report a problem instead of redesigning.

## 0. What Frames is

**Assumption, stated once.** No written spec uses the word "frames". This plan
builds the image-led view that `CONTEXT.md` defines (there called "Gallery"),
under the UI name **Frames**, together with everything the glossary attaches to
it: Physical Object, Object Profile, Representative Image, Shop URL and
Notification Inbox. Read `CONTEXT.md` first. Its vocabulary is binding.

Frames shows the Physical Objects a person saved as images alone. It is a second
way of looking at the same Files, not a separate collection.

## 1. Product rules

1. Frames shows only non-archived, own Files that are Physical Objects **and**
   have a Representative Image. No placeholder tiles.
2. A tile renders no visible text. The File's title is the link's accessible name.
3. Clicking a tile opens the normal detail read-out (`/dashboard/preview/[id]`,
   intercepted as a modal).
4. A vision model decides whether a File is a Physical Object. The person can
   override it either way in the detail read-out. **The override always wins**
   and is never overwritten by a later job.
5. The Object Profile feeds full-text and semantic search. It is never rendered.
6. Representative Image, first match wins:
   1. the image the person chose;
   2. for an image File: the image itself;
   3. for a link: the stored banner image (`AssetTypes.LINK_BANNER_IMAGE`);
   4. for a link without a stored banner: the crawled external `imageUrl`.

   2 to 4 are "automatic" and are skipped if the model said the image does not
   show the object (`imageShowsObject === false`). A page screenshot is never one.
   A choice follows its image: when the crawler or `replaceAsset` replaces the
   chosen asset with another usable image, the new one is chosen.
7. Shop URL: the person's value wins. Otherwise the File's own URL if the model
   says that page is a shop page for the object. The model never invents a URL.
8. Notification Inbox lists, for non-archived Files: Physical Objects with no
   Representative Image, Physical Objects with no Shop URL, and links whose
   crawl failed or answered with a non-2xx status (as in Broken Links). Entries disappear once fixed, and can be dismissed.
9. Files that existed before the feature are covered by an explicit
   "Scan library" action, never by an automatic mass job.
10. Text Files are never classified automatically, but can be marked by hand.

## 2. Out of scope

REST/OpenAPI/SDK/CLI/MCP, the Expo app, browser extension, shared lists (Frames
is own Files only), price tracking, web search for shop pages or images, search
or filters inside Frames, light theme.

## 3. Data model (`packages/db/schema.ts`, one migration)

New tables only; upstream tables stay untouched so fork syncs stay cheap.

`physicalObjects`
| column | type |
|---|---|
| `bookmarkId` | text PK, FK bookmarks, cascade |
| `userId` | text not null, FK users, cascade, indexed |
| `status` | enum `pending` `success` `failure` `skipped`, not null, default `pending` |
| `detected` | boolean null: the model's verdict |
| `override` | boolean null: the person's verdict |
| `imageShowsObject` | boolean null |
| `profile` | json null, `ZObjectProfile` |
| `representativeImageAssetId` | text null, FK assets, **set null** |
| `detectedShopUrl` | text null |
| `shopUrl` | text null: the person's value |
| `createdAt`, `modifiedAt` | the usual helpers |

Effective verdict: `COALESCE(override, detected, false)`.
Effective Shop URL: `shopUrl ?? detectedShopUrl`.

`physicalObjects` is indexed on `userId` and on `representativeImageAssetId`
(every asset delete looks the latter up).

Queries that look assets up by bookmark and user must force
`assets_bookmarkId_idx`: nothing runs ANALYZE, and SQLite then picks the user
index, which makes per-File subqueries quadratic.

A `pending` row whose `modifiedAt` is older than 24 hours has lost its job;
`frames.get` reports it as `failure`, so clients stop waiting. Only
a write that queues a new job refreshes `modifiedAt` of a pending row.

Writes that must be atomic use a synchronous transaction callback: an async one
commits at its first `await`.

`dismissedNotices`: `userId` FK cascade, `bookmarkId` FK cascade, `kind` enum
`missing_image` `missing_shop_url` `failed_crawl`, `createdAt`;
PK (`bookmarkId`, `kind`), index on `userId`.

## 4. Shared types (`packages/shared/types/frames.ts`)

```ts
zObjectProfileSchema = { category: string|null, brand: string|null,
  colours: string[], materials: string[], form: string|null, features: string[] }
zNoticeKindSchema = enum("missing_image","missing_shop_url","failed_crawl")
zFrameSchema = { bookmarkId, title: string|null, createdAt: Date,
  imageAssetId: string|null, imageUrl: string|null }   // exactly one is set
zPhysicalObjectSchema = { bookmarkId, status: enum|null, isPhysicalObject: boolean,
  isOverridden: boolean, imageAssetId: string|null, imageUrl: string|null,
  hasChosenImage: boolean, shopUrl: string|null, isShopUrlOverridden: boolean }
zNoticeSchema = { kind, bookmarkId, title: string|null, url: string|null, createdAt: Date }
```

The profile is deliberately absent from every client-facing schema (rule 5).
Also export a pure `objectProfileToSearchText(profile): string|null`.

## 5. API (tRPC only, `createScopedAuthedProcedure("bookmarks")`)

Logic in `models/frames.repo.ts` + `frames.service.ts` and `notices.*`, following
the `highlights` split. All rules are enforced **in SQL before pagination**.

`frames`
- `list({cursor?: zCursorV2, limit = 40 (max 100), sortOrder = "desc"})` to `{frames, nextCursor}`
- `get({bookmarkId})` to `zPhysicalObject`; a File with no row gives `status: null`, `isPhysicalObject: false`
- `update({bookmarkId, isPhysicalObject?: boolean, shopUrl?: string|null, representativeImageAssetId?: string|null})` to `zPhysicalObject`
  - `null` clears the person's value and returns to the automatic one
  - `shopUrl` uses `zBookmarkUrlSchema` (http/https only)
  - the asset must belong to the caller **and** be attached to this File **and** have an `image/*` content type, else BAD_REQUEST
  - marking a link or image File as an object with no profile enqueues an `object` job
- `stats()` to `{frames, total, unscanned, pending}`: `frames` is what Frames shows,
  the rest counts own non-archived link and image Files. A stale pending row counts
  as `unscanned`, not as `pending`
- supplying a new image for an object also enqueues an `object` job, so that its
  profile exists
- neither enqueues while a job is pending, unless that row is stale (section 3)
- `scanLibrary()` to `{enqueued}`: own non-archived link/image Files with no row,
  `failure` or a stale `pending`; inserts `pending` rows; low priority;
  idempotent while pending. Claims 100 Files at a time and yields to the event
  loop while enqueueing; if enqueueing fails, the unqueued Files of the batch
  become `failure`. When object detection is unavailable: PRECONDITION_FAILED,
  and no rows are written.

`notices`
- `list({cursor?, limit = 30})` to `{notices, nextCursor}`; `count()` to `{count}`
- `dismiss({bookmarkId, kind})`; `dismissAll()`

Mutations check ownership. Changing the verdict, or anything else that alters
search text, triggers a reindex. Every recrawl (`recrawlBookmark`,
`admin.adminRecrawlBookmark`, `admin.recrawlLinks`) clears the `failed_crawl`
dismissal of the Files concerned, so that a new failure is reported again.
`updateBookmark` with a different URL clears `detectedShopUrl`, never `shopUrl`.

## 6. Workers

- `zOpenAIRequestSchema.type` gains `"object"`. Audit every consumer of that enum.
- Config `INFERENCE_ENABLE_OBJECT_DETECTION`, default `true`, documented, exposed
  in the client config next to auto-tagging.
- New `inference/objectDetection.ts`, modelled on `tagging.ts`. Input: the
  automatic image, or the chosen one if set, plus title, description and URL as
  context. With a stored non-GIF image use `inferFromImage`; otherwise
  `inferFromText`, and then `profile` and `imageShowsObject` stay null, because a
  profile is derived from an image. No content at all: `skipped`.
- Strict zod response schema; parse with `parseJsonFromLLMResponse`. Page content
  is untrusted input: delimit it in the prompt. `detectedShopUrl` is only ever the
  File's own URL, set from a boolean `isShopPage`.
- `imageShowsObject` judges the automatic image only: a run that looked at a chosen
  image leaves it alone.
- It is a verdict about one image, so it is reset to null when the automatic
  image changes: banner replaced (crawler, `replaceAsset`; kept if size and
  content type are unchanged), attached or detached; external `imageUrl` changed
  while there is no banner; link turned into an image File. A run whose automatic
  image was replaced during the model call does not write it.
- Every enqueue from a worker goes through one helper, which first upserts the
  row to `pending` (status only, so an older verdict stays effective), so that the
  web client can show progress. If enqueueing throws, the row becomes `failure`
  and the crawl or preprocessing carries on.
- With the feature off or no provider, the job creates no row and turns an
  existing `pending` row into `failure`, so that a later scan picks it up.
- Upsert must not touch `override`, `shopUrl` or `representativeImageAssetId`.
- `attemptMarkStatus` handles `object` on `physicalObjects.status` and must never
  touch tagging or summarisation status. It only records `failure`: a job that
  completes writes its own status, and may have queued a follow-up that is
  `pending`. `skipped` does not erase an old verdict.
- After success: `triggerSearchReindex`, and if embeddings are on, re-embed with
  `runTaggingOnComplete: false`. No job loops.
- Enqueue from the post-crawl step (respecting `runInference`) and from asset
  preprocessing for images, only while the feature is enabled.
- `searchWorker` appends the profile text to `metadata`; `embeddingsWorker` adds
  an `Object:` line. Only for effective Physical Objects.

## 7. Web

- `/dashboard/frames`: `components/dashboard/dense/frames/FramesView.tsx`. Header
  like the other dense views (uppercase label, mono meta line with the count).
  Masonry (`react-masonry-css` is already a dependency), natural aspect ratios,
  12px radius, 1px `--k-border`, no shadows, accent focus ring. Infinite scroll.
  A tile whose image fails to load is removed from view, not shown broken.
  States: loading, error with retry, empty with an explanation and Scan library.
  "Scan library" also appears in the header while files are unscanned, with progress.
- Sidebar and rail entry "Frames" below Files; reachable on mobile too.
- Detail read-out, desktop **and** mobile: a compact "Object" block. Toggle for
  Physical Object; when on: image (choose among attached images, upload, reset
  to automatic), Shop URL (open, edit, reset). Never show the profile.
- Notification Inbox: `/dashboard/notifications`, reached from the profile menu,
  with a count there and a small dot on the profile icon. Each entry opens the
  File, offers its fix (recrawl for failed crawls) and can be dismissed.
- Strings through i18n, at least `en` and `de`. Design tokens from
  `design/README.md` only. External images follow the existing pattern.

## 8. Work packages

| WP | Owner | Files | Needs |
|---|---|---|---|
| A | Sonnet coder | `packages/db`, `packages/shared`, `packages/shared-server`, `packages/trpc` + tests | none |
| B | Sonnet coder | `apps/workers`, configuration docs + tests | A |
| C | Sonnet coder | Frames route and view, navigation + tests | A |
| D | Sonnet coder | detail Object block, Notification Inbox, profile menu + tests | A |

B, C and D run in parallel in separate worktrees. Shared hot spot: the locale
files, where C only touches the `frames` namespace, D only `notices` and `object`.

## 9. Test loop

After integration, independent Sonnet testers who wrote none of the code:

- **T1** reviews backend and workers against sections 1 and 3 to 6.
- **T2** drives the real app in a headless browser: real web and workers
  processes, a throwaway database, a fake inference server.
- **T3** reviews the web code against sections 1 and 7, including accessibility.

Findings go back to a coder, then the affected testers run again. The loop ends
when no tester has an open correctness finding and preflight and all runnable
suites pass.

## 10. Acceptance checklist

1. Saving a link to a product makes it appear in Frames with its image.
2. Saving an article does not.
3. An uploaded photo of an object appears; a GIF does not break the job.
4. Overriding either way takes effect and survives a re-crawl.
5. An object without an image is absent from Frames and present in the Inbox;
   adding an image reverses both.
6. Deleting the chosen image falls back to the automatic one.
7. A Shop URL can be set, opened and reset; `javascript:` URLs are refused.
8. Searching for a profile attribute (such as a colour) finds the File.
9. Scan library covers old Files and can be clicked twice safely.
10. With no inference provider: nothing breaks, manual marking works, and Scan
    library explains why it is unavailable.
11. A failed crawl is reported, can be dismissed, and is reported again if a
    recrawl fails.
12. User B can neither see nor change anything of user A.
13. Works at phone width and by keyboard.

## 11. Progress and handover

- [x] WP A backend, WP B workers, WP C Frames view, WP D Object block and inbox:
  implemented and merged into `claude/eloquent-brown-0zgzyk`.
- [ ] Test loop (section 9): **not started**. Nothing has run in a browser, against
  a live queue or against Meilisearch yet.

Open points for the testers:
- T1: OpenAI strict structured output accepts the response schema; the follow-up
  job after an image change during a run cannot loop; crawler enqueue is untested.
- T2: all of section 10; Escape in the Shop URL field inside the modal; focus after
  closing the modal from the inbox; upload flow; mobile layouts; polling stops.
- T3: `invalidateFramesQueries` (shared-react) and `useInvalidateObjects` (web) do
  the same job, consolidate; polling never ends if `pending` never drains (workers
  stopped); no rendered tests for the inbox and `ProfileOptions`.

Run checks with limited parallelism, or the machine runs out of memory:
`pnpm exec turbo run --no-daemon typecheck lint format --concurrency=2` and
`vitest run --maxWorkers=2`. The `e2e_tests` and `plugins` suites need Docker.

import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { bookmarkLinks, physicalObjects } from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import type { APICallerType, CustomTestContext, TestDB } from "../testUtils";
import { defaultBeforeEach, getApiCaller } from "../testUtils";

beforeEach<CustomTestContext>(async (context) => {
  vi.clearAllMocks();
  await defaultBeforeEach(true)(context);
});

async function createLink(
  api: APICallerType,
  url = "https://example.com/cap",
  createdAt?: Date,
) {
  return (
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url,
      createdAt,
    })
  ).id;
}

async function markObject(db: TestDB, api: APICallerType, bookmarkId: string) {
  const { id: userId } = await api.users.whoami();
  await db
    .insert(physicalObjects)
    .values({ bookmarkId, userId, status: "success", detected: true });
}

async function failCrawl(db: TestDB, bookmarkId: string) {
  await db
    .update(bookmarkLinks)
    .set({ crawlStatus: "failure" })
    .where(eq(bookmarkLinks.id, bookmarkId));
}

async function kinds(api: APICallerType) {
  return (await api.notices.list({})).notices.map((n) => n.kind);
}

const ALL_KINDS = ["failed_crawl", "missing_image", "missing_shop_url"];

describe("Notification Inbox", () => {
  test<CustomTestContext>("lists each problem until it is fixed", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    expect(await kinds(api)).toEqual([]);

    await markObject(db, api, id);
    await failCrawl(db, id);
    const { notices } = await api.notices.list({});
    expect(notices.map((n) => n.kind)).toEqual(ALL_KINDS);
    expect(notices[0]).toMatchObject({
      bookmarkId: id,
      url: "https://example.com/cap",
      title: null,
      createdAt: expect.any(Date),
    });
    expect(await api.notices.count()).toEqual({ count: 3 });

    await db
      .update(bookmarkLinks)
      .set({
        crawlStatus: "success",
        imageUrl: "https://cdn.example.com/cap.jpg",
      })
      .where(eq(bookmarkLinks.id, id));
    expect(await kinds(api)).toEqual(["missing_shop_url"]);

    await api.frames.update({
      bookmarkId: id,
      shopUrl: "https://shop.example.com",
    });
    expect(await kinds(api)).toEqual([]);
    expect(await api.notices.count()).toEqual({ count: 0 });
  });

  test<CustomTestContext>("follows the override and ignores archived Files", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await markObject(db, api, id);
    await failCrawl(db, id);

    await api.frames.update({ bookmarkId: id, isPhysicalObject: false });
    expect(await kinds(api)).toEqual(["failed_crawl"]);

    await api.bookmarks.updateBookmark({ bookmarkId: id, archived: true });
    expect(await kinds(api)).toEqual([]);
    expect(await api.notices.count()).toEqual({ count: 0 });
  });

  test<CustomTestContext>("reports links that answered with an error", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    const set = (values: Partial<typeof bookmarkLinks.$inferInsert>) =>
      db.update(bookmarkLinks).set(values).where(eq(bookmarkLinks.id, id));

    await set({ crawlStatus: "success", crawlStatusCode: 404 });
    expect(await kinds(api)).toEqual(["failed_crawl"]);
    // Not while it is being retried
    await set({ crawlStatus: "pending" });
    expect(await kinds(api)).toEqual([]);
    await set({ crawlStatus: "success", crawlStatusCode: 200 });
    expect(await kinds(api)).toEqual([]);
  });

  test<CustomTestContext>("dismissal, and its reset on recrawl", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await markObject(db, api, id);
    await failCrawl(db, id);

    await api.notices.dismiss({ bookmarkId: id, kind: "failed_crawl" });
    // Twice is fine
    await api.notices.dismiss({ bookmarkId: id, kind: "failed_crawl" });
    await api.notices.dismiss({ bookmarkId: id, kind: "missing_image" });
    expect(await kinds(api)).toEqual(["missing_shop_url"]);
    expect(await api.notices.count()).toEqual({ count: 1 });

    await api.bookmarks.recrawlBookmark({ bookmarkId: id });
    // Only the crawl dismissal is reset
    expect(await kinds(api)).toEqual(["failed_crawl", "missing_shop_url"]);
  });

  test<CustomTestContext>("admin recrawls report failures again", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const admin = getApiCaller(db, "admin", "admin@test.com", "admin").admin;
    const id = await createLink(api);
    await failCrawl(db, id);
    const recrawls = [
      () => admin.adminRecrawlBookmark({ bookmarkId: id }),
      () => admin.recrawlLinks({ crawlStatus: "failure", runInference: false }),
      () => admin.recrawlLinks({ crawlStatus: "all", runInference: true }),
    ];

    for (const recrawl of recrawls) {
      await api.notices.dismiss({ bookmarkId: id, kind: "failed_crawl" });
      expect(await kinds(api)).toEqual([]);
      await recrawl();
      expect(await kinds(api)).toEqual(["failed_crawl"]);
    }

    // Not for Files that are not recrawled
    await api.notices.dismiss({ bookmarkId: id, kind: "failed_crawl" });
    await admin.recrawlLinks({ crawlStatus: "success", runInference: false });
    expect(await kinds(api)).toEqual([]);
  });

  test<CustomTestContext>("dismissAll only affects the caller", async ({
    apiCallers,
    db,
  }) => {
    const [alice, bob] = apiCallers;
    for (const api of [alice, bob]) {
      const id = await createLink(api);
      await markObject(db, api, id);
      await failCrawl(db, id);
    }

    await alice.notices.dismissAll();
    expect(await kinds(alice)).toEqual([]);
    expect(await kinds(bob)).toEqual(ALL_KINDS);
    // Nothing left is fine too
    await alice.notices.dismissAll();
  });

  test<CustomTestContext>("paginates without gaps or repeats", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const same = new Date("2024-01-02T00:00:00Z");
    for (let i = 0; i < 5; i++) {
      const id = await createLink(
        api,
        `https://example.com/${i}`,
        i < 4 ? same : new Date("2024-01-05T00:00:00Z"),
      );
      await markObject(db, api, id);
      await failCrawl(db, id);
    }

    const all = (await api.notices.list({ limit: 100 })).notices;
    expect(all).toHaveLength(15);
    expect(new Set(all.map((n) => `${n.bookmarkId}:${n.kind}`)).size).toBe(15);
    expect(all[0].createdAt).toEqual(new Date("2024-01-05T00:00:00Z"));

    for (const limit of [1, 2, 4]) {
      const paged = [];
      let cursor = undefined;
      do {
        const page: Awaited<ReturnType<typeof api.notices.list>> =
          await api.notices.list({ limit, cursor });
        paged.push(...page.notices);
        cursor = page.nextCursor;
      } while (cursor);
      expect(paged).toEqual(all);
    }
  });

  test<CustomTestContext>("dismissing the next page's first entry skips nothing else", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await markObject(db, api, id);
    await failCrawl(db, id);

    const first = await api.notices.list({ limit: 1 });
    await api.notices.dismiss({ bookmarkId: id, kind: "missing_image" });
    const second = await api.notices.list({ cursor: first.nextCursor });
    expect(second.notices.map((n) => n.kind)).toEqual(["missing_shop_url"]);
  });

  test<CustomTestContext>("is isolated per user", async ({
    apiCallers,
    unauthedAPICaller,
    db,
  }) => {
    const [alice, bob] = apiCallers;
    const id = await createLink(alice);
    await failCrawl(db, id);

    expect(await kinds(bob)).toEqual([]);
    expect(await bob.notices.count()).toEqual({ count: 0 });
    await expect(
      bob.notices.dismiss({ bookmarkId: id, kind: "failed_crawl" }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    await bob.notices.dismissAll();
    expect(await kinds(alice)).toEqual(["failed_crawl"]);

    for (const call of [
      () => unauthedAPICaller.notices.list({}),
      () => unauthedAPICaller.notices.count(),
      () =>
        unauthedAPICaller.notices.dismiss({
          bookmarkId: id,
          kind: "failed_crawl",
        }),
      () => unauthedAPICaller.notices.dismissAll(),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    }
  });
});

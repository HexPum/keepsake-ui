import { and, eq } from "drizzle-orm";
import { getBookmarkDomain } from "network";
import { z } from "zod";

import type { ZOpenAIRequest } from "@karakeep/shared-server";
import type {
  InferenceClient,
  InferenceResponse,
} from "@karakeep/shared/inference";
import type { ZObjectProfile } from "@karakeep/shared/types/frames";
import { db } from "@karakeep/db";
import { bookmarks, physicalObjects, users } from "@karakeep/db/schema";
import {
  addLogFields,
  EmbeddingsQueue,
  OpenAIQueue,
  setSpanAttributes,
  triggerSearchReindex,
} from "@karakeep/shared-server";
import { ASSET_TYPES, readAsset } from "@karakeep/shared/assetdb";
import serverConfig from "@karakeep/shared/config";
import logger from "@karakeep/shared/logger";
import { buildObjectDetectionPrompt } from "@karakeep/shared/prompts.server";
import { DequeuedJob, EnqueueOptions } from "@karakeep/shared/queueing";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { objectProfileToSearchText } from "@karakeep/shared/types/frames";
import { Bookmark } from "@karakeep/trpc/models/bookmarks";
import {
  getObjectSearchText,
  resolveRepresentativeImage,
} from "@karakeep/trpc/models/frames.repo";

import type { InferenceOutcome } from "./inferenceWorker";
import { parseJsonFromLLMResponse } from "./llmJson";

const MAX_PROFILE_VALUE_LENGTH = 100;
const MAX_PROFILE_FEATURE_LENGTH = 200;
const MAX_PROFILE_LIST_LENGTH = 12;

const VISION_CONTENT_TYPES = new Set<string>([
  ASSET_TYPES.IMAGE_JPEG,
  ASSET_TYPES.IMAGE_PNG,
  ASSET_TYPES.IMAGE_WEBP,
]);

/**
 * What the model is asked for. Every property is required and nullable rather
 * than optional, as OpenAI structured outputs demand.
 */
export const objectDetectionResponseSchema = z.object({
  isPhysicalObject: z.boolean(),
  imageShowsObject: z.boolean().nullable(),
  isShopPage: z.boolean(),
  profile: z
    .object({
      category: z.string().nullable(),
      brand: z.string().nullable(),
      colours: z.array(z.string()),
      materials: z.array(z.string()),
      form: z.string().nullable(),
      features: z.array(z.string()),
    })
    .nullable(),
});

// What is accepted: weaker local models omit or null parts. Anything of the
// wrong type is dropped, only the verdict itself is mandatory.
const lenientText = z.string().nullish().catch(null);
const lenientList = z.array(z.unknown()).nullish().catch(null);
const lenientBoolean = z.boolean().nullish().catch(null);
const lenientResponseSchema = z.object({
  isPhysicalObject: z.boolean(),
  imageShowsObject: lenientBoolean,
  isShopPage: lenientBoolean,
  profile: z
    .object({
      category: lenientText,
      brand: lenientText,
      colours: lenientList,
      materials: lenientList,
      form: lenientText,
      features: lenientList,
    })
    .nullish()
    .catch(null),
});

function clampText(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") {
    return null;
  }
  return value.trim().slice(0, maxLength).trim() || null;
}

function clampList(
  values: unknown[] | null | undefined,
  maxLength: number,
): string[] {
  const clamped = (values ?? [])
    .map((value) => clampText(value, maxLength))
    .filter((value) => value !== null);
  return [...new Set(clamped)].slice(0, MAX_PROFILE_LIST_LENGTH);
}

/** Throws if the response holds no usable verdict. */
export function parseObjectDetectionResponse(response: string) {
  const parsed = lenientResponseSchema.parse(
    parseJsonFromLLMResponse(response),
  );
  let profile: ZObjectProfile | null = null;
  if (parsed.profile) {
    const candidate: ZObjectProfile = {
      category: clampText(parsed.profile.category, MAX_PROFILE_VALUE_LENGTH),
      brand: clampText(parsed.profile.brand, MAX_PROFILE_VALUE_LENGTH),
      colours: clampList(parsed.profile.colours, MAX_PROFILE_VALUE_LENGTH),
      materials: clampList(parsed.profile.materials, MAX_PROFILE_VALUE_LENGTH),
      form: clampText(parsed.profile.form, MAX_PROFILE_VALUE_LENGTH),
      features: clampList(parsed.profile.features, MAX_PROFILE_FEATURE_LENGTH),
    };
    // A profile that says nothing is no profile.
    profile = objectProfileToSearchText(candidate) ? candidate : null;
  }
  return {
    isPhysicalObject: parsed.isPhysicalObject,
    imageShowsObject: parsed.imageShowsObject ?? null,
    isShopPage: parsed.isShopPage ?? false,
    profile,
  };
}

function isHttpUrl(url: string): boolean {
  try {
    return ["http:", "https:"].includes(new URL(url).protocol);
  } catch {
    return false;
  }
}

/**
 * Marks the File as pending, which is what tells the web client to wait for the
 * result, then enqueues the job. Never throws because of the queue: the follow-up
 * work of a crawl does not depend on it.
 */
export async function enqueueObjectDetection(
  bookmarkId: string,
  opts: EnqueueOptions,
) {
  if (!serverConfig.inference.enableObjectDetection) {
    return;
  }
  // Writes the status alone: any verdict, image and Shop URL stay as they are
  if (!(await upsertStatus(bookmarkId, "pending"))) {
    return;
  }
  try {
    await OpenAIQueue.enqueue({ bookmarkId, type: "object" }, opts);
  } catch (e) {
    logger.error(
      `[inference] Failed to enqueue object detection for bookmark "${bookmarkId}": ${e}`,
    );
    await upsertStatus(bookmarkId, "failure");
  }
}

/**
 * Detection cannot run at all: a File that was waiting for it is marked failed,
 * so that a later library scan picks it up. No row is created.
 */
export async function markObjectDetectionUnavailable(bookmarkId: string) {
  await db
    .update(physicalObjects)
    .set({ status: "failure" })
    .where(
      and(
        eq(physicalObjects.bookmarkId, bookmarkId),
        eq(physicalObjects.status, "pending"),
      ),
    );
}

/**
 * Writes the status alone, leaving any verdict and profile as they are. Returns
 * false if there is no such File.
 */
async function upsertStatus(
  bookmarkId: string,
  status: "pending" | "failure" | "skipped",
) {
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { userId: true },
  });
  if (!bookmark) {
    return false;
  }
  await db
    .insert(physicalObjects)
    .values({ bookmarkId, userId: bookmark.userId, status })
    .onConflictDoUpdate({
      target: physicalObjects.bookmarkId,
      set: { status, modifiedAt: new Date() },
    });
  return true;
}

/**
 * Called once the queue has given up on a job. A job that completes has written
 * its own status, and may since have queued a follow-up, which is pending.
 */
export async function markObjectDetectionFailed(bookmarkId: string) {
  await upsertStatus(bookmarkId, "failure");
}

async function fetchBookmark(bookmarkId: string) {
  return await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: { link: true, text: true, asset: true },
  });
}

/** The stored image, if it exists and a vision model can take it. */
async function loadVisionImage(userId: string, assetId: string) {
  try {
    const { asset, metadata } = await readAsset({ userId, assetId });
    if (!VISION_CONTENT_TYPES.has(metadata.contentType)) {
      return null;
    }
    return {
      contentType: metadata.contentType,
      base64: asset.toString("base64"),
    };
  } catch (e) {
    // Missing on disk or in the object store. Anything else is worth a retry.
    const error = e as { code?: string; name?: string };
    if (error.code === "ENOENT" || error.name === "NoSuchKey") {
      logger.warn(`[inference] Asset ${assetId} is missing from the store`);
      return null;
    }
    throw e;
  }
}

export async function runObjectDetection(
  bookmarkId: string,
  job: DequeuedJob<ZOpenAIRequest>,
  inferenceClient: InferenceClient,
): Promise<InferenceOutcome> {
  const jobId = job.id;
  if (!serverConfig.inference.enableObjectDetection) {
    logger.debug(
      `[inference][${jobId}] Skipping object detection for bookmark with id "${bookmarkId}" because it's disabled in the config.`,
    );
    await markObjectDetectionUnavailable(bookmarkId);
    return "skipped";
  }

  const bookmark = await fetchBookmark(bookmarkId);
  if (!bookmark) {
    logger.info(
      `[inference][${jobId}] Bookmark ${bookmarkId} not found, it might have been deleted already. Skipping ...`,
    );
    return "skipped";
  }

  setSpanAttributes({
    "user.id": bookmark.userId,
    "bookmark.id": bookmark.id,
    "inference.type": "object",
  });
  addLogFields<"inferenceWorker.run">({
    "user.id": bookmark.userId,
    "bookmark.url": bookmark.link?.url,
    "bookmark.domain": getBookmarkDomain(bookmark.link?.url),
    "bookmark.content_type": bookmark.type,
    "crawler.status_code": bookmark.link?.crawlStatusCode ?? undefined,
  });

  // Only links and images are classified automatically. Other Files get here
  // when the person marked one and chose an image, to derive its profile.
  const isClassifiable =
    bookmark.type === BookmarkTypes.LINK ||
    bookmark.asset?.assetType === "image";

  const image = await resolveRepresentativeImage(db, bookmarkId, {
    ignoreImageShowsObject: true,
  });
  // An external image is never fetched.
  const visionImage = image?.assetId
    ? await loadVisionImage(bookmark.userId, image.assetId)
    : null;

  const title = bookmark.title || bookmark.link?.title || "";
  const description = bookmark.link?.description ?? "";
  const url =
    bookmark.link?.url ??
    bookmark.asset?.sourceUrl ??
    bookmark.text?.sourceUrl ??
    "";
  const content =
    (bookmark.link
      ? await Bookmark.getBookmarkPlainTextContent(
          bookmark.link,
          bookmark.userId,
        )
      : (bookmark.asset?.content ?? bookmark.text?.text)) ?? "";

  const hasText = [title, description, content].some((v) => v.trim());
  if (!visionImage && (!isClassifiable || !hasText)) {
    logger.info(
      `[inference][${jobId}] No content found for bookmark "${bookmarkId}". Skipping object detection.`,
    );
    await upsertStatus(bookmarkId, "skipped");
    return "skipped";
  }

  const userSettings = await db.query.users.findFirst({
    where: eq(users.id, bookmark.userId),
    columns: { inferredTagLang: true },
  });
  const prompt = await buildObjectDetectionPrompt(
    userSettings?.inferredTagLang ?? serverConfig.inference.inferredTagLang,
    `URL: ${url}
Title: ${title}
Description: ${description}
Content: ${content}`,
    serverConfig.inference.contextLength,
    !!visionImage,
  );
  addLogFields<"inferenceWorker.run">({
    "inference.model": visionImage
      ? serverConfig.inference.imageModel
      : serverConfig.inference.textModel,
    "inference.prompt.size": Buffer.byteLength(prompt, "utf8"),
  });

  const opts = {
    schema: objectDetectionResponseSchema,
    abortSignal: job.abortSignal,
  };
  const response: InferenceResponse = visionImage
    ? await inferenceClient.inferFromImage(
        prompt,
        visionImage.contentType,
        visionImage.base64,
        opts,
      )
    : await inferenceClient.inferFromText(prompt, opts);

  let result: ReturnType<typeof parseObjectDetectionResponse>;
  try {
    result = parseObjectDetectionResponse(response.response);
  } catch (e) {
    const responseSneak = response.response.substring(0, 20);
    throw new Error(
      `[inference][${jobId}] The model didn't respond with the expected JSON: ${e}. Here's a sneak peak from the response: ${responseSneak}`,
    );
  }
  addLogFields<"inferenceWorker.run">({
    "inference.total_tokens": response.totalTokens,
  });

  // The model call takes a while: look again at what may have changed.
  const stillExists = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    columns: { id: true },
    with: { link: { columns: { url: true } } },
  });
  if (!stillExists) {
    return "skipped";
  }
  const latestImage = await resolveRepresentativeImage(db, bookmarkId, {
    ignoreImageShowsObject: true,
  });
  const hasNewChosenImage =
    !!latestImage?.isChosen &&
    (!image?.isChosen || image.assetId !== latestImage.assetId);

  // Only the automatic image is judged. Without a Physical Object there is
  // nothing for it to show, and a `false` would hide the image should the
  // person mark the File as an object after all.
  const replacedMeanwhile =
    !latestImage?.isChosen && latestImage?.assetId !== image?.assetId;
  const judgedAutomaticImage =
    !!visionImage && !image?.isChosen && !replacedMeanwhile;
  const imageShowsObject = result.isPhysicalObject
    ? result.imageShowsObject
    : null;

  // A profile describes the image: keep the old one unless this run saw an
  // image that is still the right one.
  const profile =
    visionImage &&
    !hasNewChosenImage &&
    !(judgedAutomaticImage && imageShowsObject === false)
      ? result.profile
      : null;

  const values = {
    status: "success" as const,
    ...(isClassifiable
      ? {
          detected: result.isPhysicalObject,
          detectedShopUrl:
            result.isShopPage &&
            bookmark.link &&
            // Not if the URL was changed while the model was working
            bookmark.link.url === stillExists.link?.url &&
            isHttpUrl(bookmark.link.url)
              ? bookmark.link.url
              : null,
        }
      : {}),
    ...(judgedAutomaticImage ? { imageShowsObject } : {}),
    ...(profile ? { profile } : {}),
  };

  const textBefore = await getObjectSearchText(db, bookmarkId);
  // The person's columns (override, shopUrl, representativeImageAssetId) are
  // deliberately absent.
  await db
    .insert(physicalObjects)
    .values({ ...values, bookmarkId, userId: bookmark.userId })
    .onConflictDoUpdate({
      target: physicalObjects.bookmarkId,
      set: { ...values, modifiedAt: new Date() },
    });
  const textAfter = await getObjectSearchText(db, bookmarkId);

  const enqueueOpts: EnqueueOptions = {
    priority: job.priority,
    groupId: bookmark.userId,
  };
  await triggerSearchReindex(bookmarkId, enqueueOpts);
  // The object text is part of the embedded text. A File that had none and
  // still has none keeps the same vector.
  if (serverConfig.embedding.enableAutoIndexing && (textBefore || textAfter)) {
    await EmbeddingsQueue.enqueue(
      { bookmarkId, type: "embed", runTaggingOnComplete: false },
      enqueueOpts,
    );
  }

  // An image chosen during the model call was not looked at, and the API does
  // not enqueue while a File is still pending.
  if (hasNewChosenImage) {
    await enqueueObjectDetection(bookmarkId, enqueueOpts);
  }

  return "done";
}

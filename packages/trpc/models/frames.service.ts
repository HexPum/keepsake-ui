import { TRPCError } from "@trpc/server";

import type { DB } from "@karakeep/db";
import { AssetTypes } from "@karakeep/db/schema";
import {
  AIProviderConfigService,
  EmbeddingsQueue,
  OpenAIQueue,
  QueuePriority,
  triggerSearchReindex,
} from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { InferenceClientFactory } from "@karakeep/shared/inference";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import type { ZPhysicalObject } from "@karakeep/shared/types/frames";
import type { ZCursor } from "@karakeep/shared/types/pagination";

import type { Actor } from "../lib/actor";
import { actorUserId } from "../lib/actor";
import { FramesRepo } from "./frames.repo";
import type { PhysicalObjectUserValues } from "./frames.repo";

// These all assume that the caller's ownership of the File has been checked.
export class FramesService {
  private repo: FramesRepo;

  constructor(private db: DB) {
    this.repo = new FramesRepo(db);
  }

  async list(
    actor: Actor,
    opts: {
      cursor?: ZCursor | null;
      limit: number;
      sortOrder: "asc" | "desc";
    },
  ) {
    return await this.repo.list(actorUserId(actor), opts);
  }

  async get(bookmarkId: string): Promise<ZPhysicalObject> {
    const state = await this.getState(bookmarkId);
    return {
      bookmarkId,
      status: state.status,
      isPhysicalObject: state.override ?? state.detected ?? false,
      isOverridden: state.override !== null,
      imageAssetId: state.imageAssetId,
      imageUrl: state.imageUrl,
      hasChosenImage: state.chosenImageAssetId !== null,
      shopUrl: state.shopUrl,
      isShopUrlOverridden: state.userShopUrl !== null,
    };
  }

  async update(
    actor: Actor,
    input: {
      bookmarkId: string;
      isPhysicalObject?: boolean;
      shopUrl?: string | null;
      representativeImageAssetId?: string | null;
    },
  ): Promise<ZPhysicalObject> {
    const { bookmarkId } = input;
    const userId = actorUserId(actor);

    if (input.representativeImageAssetId) {
      await this.ensureUsableImage(
        userId,
        bookmarkId,
        input.representativeImageAssetId,
      );
    }

    const before = await this.getState(bookmarkId);
    const values: PhysicalObjectUserValues = {
      ...(input.isPhysicalObject !== undefined
        ? { override: input.isPhysicalObject }
        : {}),
      ...(input.shopUrl !== undefined ? { shopUrl: input.shopUrl } : {}),
      ...(input.representativeImageAssetId !== undefined
        ? { representativeImageAssetId: input.representativeImageAssetId }
        : {}),
    };
    // Clearing values that were never set must not create a row, which would
    // hide the File from the library scan.
    const isNoop =
      Object.values(values).length === 0 ||
      (before.status === null &&
        Object.values(values).every((v) => v === null));
    if (isNoop) {
      return await this.get(bookmarkId);
    }
    await this.repo.upsert(bookmarkId, userId, values);

    const wasObject = before.override ?? before.detected ?? false;
    if (
      input.isPhysicalObject !== undefined &&
      input.isPhysicalObject !== wasObject
    ) {
      await this.reindex(bookmarkId, userId, before.profile !== null);
    }

    const isClassifiable =
      before.type === BookmarkTypes.LINK || before.assetType === "image";
    const needsFirstProfile =
      input.isPhysicalObject === true && isClassifiable && !before.profile;
    // The profile describes the image, so a newly supplied one is looked at,
    // whatever the type of the File.
    const isObject = input.isPhysicalObject ?? wasObject;
    const hasNewImage =
      isObject &&
      !!input.representativeImageAssetId &&
      input.representativeImageAssetId !== before.chosenImageAssetId;
    if (
      (needsFirstProfile || hasNewImage) &&
      before.status !== "pending" &&
      serverConfig.inference.enableObjectDetection
    ) {
      await this.repo.setStatus(bookmarkId, "pending");
      await this.enqueueDetection(bookmarkId, userId, QueuePriority.Default);
    }

    return await this.get(bookmarkId);
  }

  async stats(actor: Actor) {
    return await this.repo.stats(actorUserId(actor));
  }

  async scanLibrary(actor: Actor): Promise<{ enqueued: number }> {
    if (!(await this.isDetectionAvailable())) {
      throw new TRPCError({
        code: "PRECONDITION_FAILED",
        message:
          "Object detection is unavailable: it is disabled, or no inference provider is configured",
      });
    }
    const userId = actorUserId(actor);
    let enqueued = 0;
    // Files are claimed one at a time, right before being enqueued, so that a
    // failure midway cannot leave unqueued Files stuck as pending.
    for (const bookmarkId of await this.repo.getUnscanned(userId)) {
      if (!(await this.repo.claimForScan(bookmarkId, userId))) {
        continue;
      }
      await this.enqueueDetection(bookmarkId, userId, QueuePriority.Low);
      enqueued++;
    }
    return { enqueued };
  }

  private async getState(bookmarkId: string) {
    const state = await this.repo.get(bookmarkId);
    if (!state) {
      throw new TRPCError({ code: "NOT_FOUND", message: "Bookmark not found" });
    }
    return state;
  }

  private async ensureUsableImage(
    userId: string,
    bookmarkId: string,
    assetId: string,
  ) {
    const asset = await this.repo.getAsset(assetId);
    if (
      !asset ||
      asset.userId !== userId ||
      asset.bookmarkId !== bookmarkId ||
      !asset.contentType?.startsWith("image/") ||
      // A page screenshot is never a Representative Image
      asset.assetType === AssetTypes.LINK_SCREENSHOT ||
      asset.assetType === AssetTypes.ASSET_SCREENSHOT
    ) {
      throw new TRPCError({
        code: "BAD_REQUEST",
        message: "The image must be an image attached to this File",
      });
    }
  }

  private async isDetectionAvailable(): Promise<boolean> {
    return (
      serverConfig.inference.enableObjectDetection &&
      InferenceClientFactory.build(
        await AIProviderConfigService.get(this.db),
      ) !== null
    );
  }

  /** Expects the row to already be pending, and marks it failed on error. */
  private async enqueueDetection(
    bookmarkId: string,
    userId: string,
    priority: QueuePriority,
  ) {
    try {
      await OpenAIQueue.enqueue(
        { bookmarkId, type: "object" },
        { priority, groupId: userId },
      );
    } catch (e) {
      await this.repo.setStatus(bookmarkId, "failure");
      throw e;
    }
  }

  private async reindex(
    bookmarkId: string,
    userId: string,
    hasProfile: boolean,
  ) {
    await triggerSearchReindex(bookmarkId, { groupId: userId });
    // The profile is also part of the embedded text
    if (hasProfile && serverConfig.embedding.enableAutoIndexing) {
      await EmbeddingsQueue.enqueue(
        { bookmarkId, type: "embed", runTaggingOnComplete: false },
        { groupId: userId },
      );
    }
  }
}

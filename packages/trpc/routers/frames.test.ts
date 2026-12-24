import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import {
  assets,
  AssetTypes,
  bookmarkLinks,
  physicalObjects,
} from "@karakeep/db/schema";
import { AIProviderConfigService } from "@karakeep/shared-server";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import {
  getObjectSearchText,
  resolveRepresentativeImage,
} from "../models/frames.repo";
import type { APICallerType, CustomTestContext, TestDB } from "../testUtils";
import { defaultBeforeEach, getTestQueueMocks } from "../testUtils";

beforeEach<CustomTestContext>(async (context) => {
  vi.clearAllMocks();
  await defaultBeforeEach(true)(context);
});

const profile = {
  category: "cap",
  brand: null,
  colours: ["green"],
  materials: ["wool"],
  form: null,
  features: [],
};

async function createLink(
  api: APICallerType,
  url = "https://shop.example.com/cap",
  extra?: { createdAt?: Date; title?: string },
) {
  return (
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.LINK,
      url,
      ...extra,
    })
  ).id;
}

async function addAsset(
  db: TestDB,
  api: APICallerType,
  id: string,
  opts: {
    bookmarkId?: string;
    assetType?: AssetTypes;
    contentType?: string;
  } = {},
) {
  const { id: userId } = await api.users.whoami();
  await db.insert(assets).values({
    id,
    userId,
    bookmarkId: opts.bookmarkId,
    assetType: opts.assetType ?? AssetTypes.USER_UPLOADED,
    contentType: opts.contentType ?? "image/png",
  });
  return id;
}

async function createImageFile(db: TestDB, api: APICallerType, id: string) {
  await addAsset(db, api, id);
  return (
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.ASSET,
      assetType: "image",
      assetId: id,
      fileName: "photo.png",
    })
  ).id;
}

async function createTextFile(api: APICallerType) {
  return (
    await api.bookmarks.createBookmark({
      type: BookmarkTypes.TEXT,
      text: "a note",
    })
  ).id;
}

/** What the worker would write */
async function detect(
  db: TestDB,
  api: APICallerType,
  bookmarkId: string,
  values: Partial<typeof physicalObjects.$inferInsert> = {},
) {
  const { id: userId } = await api.users.whoami();
  const row = { status: "success" as const, detected: true, ...values };
  await db
    .insert(physicalObjects)
    .values({ ...row, bookmarkId, userId })
    .onConflictDoUpdate({ target: physicalObjects.bookmarkId, set: row });
}

async function setImageUrl(db: TestDB, bookmarkId: string, imageUrl: string) {
  await db
    .update(bookmarkLinks)
    .set({ imageUrl })
    .where(eq(bookmarkLinks.id, bookmarkId));
}

async function frameIds(api: APICallerType) {
  return (await api.frames.list({})).frames.map((f) => f.bookmarkId);
}

async function enableInference(db: TestDB) {
  await AIProviderConfigService.set(db, {
    activeProvider: "openai",
    openai: { apiKey: "test-key" },
  });
}

function objectJobs() {
  return getTestQueueMocks()
    .openAIEnqueue.mock.calls.filter(([payload]) => payload.type === "object")
    .map(([payload]) => payload.bookmarkId);
}

describe("Frames: representative image", () => {
  test<CustomTestContext>("precedence and every fallback", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await detect(db, api, id);

    // Nothing to show: no placeholder tile
    expect(await frameIds(api)).toEqual([]);

    // A screenshot is never used
    await addAsset(db, api, "screenshot", {
      bookmarkId: id,
      assetType: AssetTypes.LINK_SCREENSHOT,
    });
    expect(await frameIds(api)).toEqual([]);

    await setImageUrl(db, id, "https://cdn.example.com/cap.jpg");
    let [frame] = (await api.frames.list({})).frames;
    expect(frame.imageUrl).toEqual("https://cdn.example.com/cap.jpg");
    expect(frame.imageAssetId).toBeNull();

    // Two banners must not yield two tiles
    for (const assetId of ["banner-a", "banner-b"]) {
      await addAsset(db, api, assetId, {
        bookmarkId: id,
        assetType: AssetTypes.LINK_BANNER_IMAGE,
      });
    }
    let frames = (await api.frames.list({})).frames;
    expect(frames).toHaveLength(1);
    expect(frames[0].imageAssetId).toEqual("banner-a");
    expect(frames[0].imageUrl).toBeNull();

    await addAsset(db, api, "chosen", { bookmarkId: id });
    const state = await api.frames.update({
      bookmarkId: id,
      representativeImageAssetId: "chosen",
    });
    expect(state.imageAssetId).toEqual("chosen");
    expect(state.hasChosenImage).toBe(true);

    // Deleting the chosen image falls back to the automatic one
    await api.assets.detachAsset({ bookmarkId: id, assetId: "chosen" });
    expect(await api.frames.get({ bookmarkId: id })).toMatchObject({
      imageAssetId: "banner-a",
      hasChosenImage: false,
    });

    await db.delete(assets).where(eq(assets.id, "banner-a"));
    await db.delete(assets).where(eq(assets.id, "banner-b"));
    [frame] = (await api.frames.list({})).frames;
    expect(frame.imageUrl).toEqual("https://cdn.example.com/cap.jpg");
  });

  test<CustomTestContext>("only http(s) external images count", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await detect(db, api, id);

    for (const url of ["", "javascript:alert(1)", "data:image/png;base64,AA"]) {
      await setImageUrl(db, id, url);
      expect(await frameIds(api)).toEqual([]);
      expect((await api.frames.get({ bookmarkId: id })).imageUrl).toBeNull();
    }

    await setImageUrl(db, id, "HTTP://cdn.example.com/cap.jpg");
    expect(await frameIds(api)).toEqual([id]);
  });

  test<CustomTestContext>("an image File shows itself", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createImageFile(db, api, "photo");
    await detect(db, api, id);

    const [frame] = (await api.frames.list({})).frames;
    expect(frame).toMatchObject({
      bookmarkId: id,
      title: "photo.png",
      imageAssetId: "photo",
      imageUrl: null,
    });
  });

  test<CustomTestContext>("imageShowsObject=false skips automatic images only", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const photo = await createImageFile(db, api, "photo");
    const link = await createLink(api);
    await addAsset(db, api, "banner", {
      bookmarkId: link,
      assetType: AssetTypes.LINK_BANNER_IMAGE,
    });
    await setImageUrl(db, link, "https://cdn.example.com/cap.jpg");
    await detect(db, api, photo, { imageShowsObject: false });
    await detect(db, api, link, { imageShowsObject: false });

    expect(await frameIds(api)).toEqual([]);
    expect(await resolveRepresentativeImage(db, link)).toBeNull();
    // The worker can still ask what to look at
    expect(
      await resolveRepresentativeImage(db, link, {
        ignoreImageShowsObject: true,
      }),
    ).toEqual({
      assetId: "banner",
      imageUrl: null,
      contentType: "image/png",
      isChosen: false,
    });

    await addAsset(db, api, "chosen", { bookmarkId: link });
    await api.frames.update({
      bookmarkId: link,
      representativeImageAssetId: "chosen",
    });
    expect(await frameIds(api)).toEqual([link]);
    expect(await resolveRepresentativeImage(db, link)).toMatchObject({
      assetId: "chosen",
      isChosen: true,
    });
  });

  test<CustomTestContext>("choosing and resetting an image", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    const other = await createLink(api, "https://example.com/other");
    await addAsset(db, api, "banner", {
      bookmarkId: id,
      assetType: AssetTypes.LINK_BANNER_IMAGE,
    });
    await addAsset(db, api, "unattached");
    await addAsset(db, api, "elsewhere", { bookmarkId: other });
    await addAsset(db, api, "pdf", {
      bookmarkId: id,
      contentType: "application/pdf",
    });
    await addAsset(db, api, "screenshot", {
      bookmarkId: id,
      assetType: AssetTypes.LINK_SCREENSHOT,
    });
    await addAsset(db, apiCallers[1], "foreign", { bookmarkId: id });

    for (const assetId of [
      "missing",
      "unattached",
      "elsewhere",
      "pdf",
      "screenshot",
      "foreign",
    ]) {
      await expect(
        api.frames.update({
          bookmarkId: id,
          isPhysicalObject: true,
          representativeImageAssetId: assetId,
        }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    // A refused update writes nothing
    expect((await api.frames.get({ bookmarkId: id })).status).toBeNull();

    await addAsset(db, api, "chosen", { bookmarkId: id });
    await api.frames.update({
      bookmarkId: id,
      representativeImageAssetId: "chosen",
    });
    const reset = await api.frames.update({
      bookmarkId: id,
      representativeImageAssetId: null,
    });
    expect(reset).toMatchObject({
      imageAssetId: "banner",
      hasChosenImage: false,
    });
  });

  test<CustomTestContext>("a chosen asset moved to another File no longer counts", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    const other = await createLink(api, "https://example.com/other");
    await addAsset(db, api, "chosen", { bookmarkId: id });
    await api.frames.update({
      bookmarkId: id,
      representativeImageAssetId: "chosen",
    });

    await db
      .update(assets)
      .set({ bookmarkId: other })
      .where(eq(assets.id, "chosen"));

    expect(await api.frames.get({ bookmarkId: id })).toMatchObject({
      imageAssetId: null,
      hasChosenImage: false,
    });
  });
});

describe("Frames: verdict and Shop URL", () => {
  test<CustomTestContext>("the override wins both ways", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createImageFile(db, api, "photo");

    expect(await api.frames.get({ bookmarkId: id })).toMatchObject({
      status: null,
      isPhysicalObject: false,
      isOverridden: false,
      shopUrl: null,
    });

    await detect(db, api, id);
    expect(await frameIds(api)).toEqual([id]);

    let state = await api.frames.update({
      bookmarkId: id,
      isPhysicalObject: false,
    });
    expect(state).toMatchObject({
      isPhysicalObject: false,
      isOverridden: true,
      status: "success",
    });
    expect(await frameIds(api)).toEqual([]);

    // A later job does not undo it
    await detect(db, api, id, { detected: true });
    expect(await frameIds(api)).toEqual([]);

    await detect(db, api, id, { detected: false });
    state = await api.frames.update({
      bookmarkId: id,
      isPhysicalObject: true,
    });
    expect(state.isPhysicalObject).toBe(true);
    expect(await frameIds(api)).toEqual([id]);
  });

  test<CustomTestContext>("updates keep the other values", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createImageFile(db, api, "photo");
    await addAsset(db, api, "chosen", { bookmarkId: id });
    await detect(db, api, id, {
      profile,
      detectedShopUrl: "https://shop.example.com/detected",
    });
    await api.frames.update({
      bookmarkId: id,
      shopUrl: "https://shop.example.com/mine",
      representativeImageAssetId: "chosen",
    });

    let state = await api.frames.update({
      bookmarkId: id,
      isPhysicalObject: false,
    });
    expect(state).toMatchObject({
      shopUrl: "https://shop.example.com/mine",
      isShopUrlOverridden: true,
      imageAssetId: "chosen",
      hasChosenImage: true,
    });

    state = await api.frames.update({ bookmarkId: id, shopUrl: null });
    expect(state).toMatchObject({
      shopUrl: "https://shop.example.com/detected",
      isShopUrlOverridden: false,
      isPhysicalObject: false,
      isOverridden: true,
      hasChosenImage: true,
    });
    const row = await db.query.physicalObjects.findFirst();
    expect(row?.profile).toEqual(profile);
    expect(row?.detected).toBe(true);
  });

  test<CustomTestContext>("non http(s) Shop URLs are refused", async ({
    apiCallers,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    for (const shopUrl of ["javascript:alert(1)", "data:text/html,x", "shop"]) {
      await expect(
        api.frames.update({ bookmarkId: id, shopUrl }),
      ).rejects.toMatchObject({ code: "BAD_REQUEST" });
    }
    expect((await api.frames.get({ bookmarkId: id })).shopUrl).toBeNull();
  });

  test<CustomTestContext>("clearing unset values creates no row", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await api.frames.update({
      bookmarkId: id,
      shopUrl: null,
      representativeImageAssetId: null,
    });
    await api.frames.update({ bookmarkId: id });
    expect(await db.query.physicalObjects.findMany()).toHaveLength(0);
  });

  test<CustomTestContext>("marking enqueues a job only when a profile is missing", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const link = await createLink(api);
    const photo = await createImageFile(db, api, "photo");
    const text = await createTextFile(api);
    const profiled = await createLink(api, "https://example.com/profiled");
    await detect(db, api, profiled, { detected: false, profile });

    for (const bookmarkId of [link, photo, text, profiled]) {
      await api.frames.update({ bookmarkId, isPhysicalObject: true });
    }
    expect(objectJobs()).toEqual([link, photo]);
    expect((await api.frames.get({ bookmarkId: link })).status).toEqual(
      "pending",
    );
    expect((await api.frames.get({ bookmarkId: text })).status).toEqual(
      "skipped",
    );

    // Already queued
    await api.frames.update({ bookmarkId: link, isPhysicalObject: true });
    expect(objectJobs()).toHaveLength(2);
  });

  test<CustomTestContext>("verdict changes reindex, other updates don't", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createImageFile(db, api, "photo");
    await detect(db, api, id, { profile });
    const { triggerSearchReindex } = getTestQueueMocks();
    triggerSearchReindex.mockClear();

    await api.frames.update({
      bookmarkId: id,
      shopUrl: "https://shop.example.com",
    });
    await api.frames.update({ bookmarkId: id, isPhysicalObject: true });
    expect(triggerSearchReindex).not.toHaveBeenCalled();
    expect(await getObjectSearchText(db, id)).toEqual("cap, green, wool");

    await api.frames.update({ bookmarkId: id, isPhysicalObject: false });
    expect(triggerSearchReindex).toHaveBeenCalledTimes(1);
    expect(await getObjectSearchText(db, id)).toBeNull();
  });
});

describe("Frames: listing", () => {
  test<CustomTestContext>("excludes archived Files and non-objects", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const object = await createImageFile(db, api, "a");
    const archived = await createImageFile(db, api, "b");
    const article = await createImageFile(db, api, "c");
    await createImageFile(db, api, "d");
    await detect(db, api, object);
    await detect(db, api, archived);
    await detect(db, api, article, { detected: false });
    await api.bookmarks.updateBookmark({
      bookmarkId: archived,
      archived: true,
    });

    expect(await frameIds(api)).toEqual([object]);
  });

  test<CustomTestContext>("paginates without gaps or repeats", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const same = new Date("2024-01-02T00:00:00Z");
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      const id = await createLink(api, `https://example.com/${i}`, {
        createdAt: i < 5 ? same : new Date(`2024-01-0${i}T00:00:00Z`),
      });
      await setImageUrl(db, id, "https://cdn.example.com/i.jpg");
      await detect(db, api, id);
      ids.push(id);
    }
    // Files without an image must not take up room in a page
    for (let i = 0; i < 3; i++) {
      const id = await createLink(api, `https://example.com/none-${i}`, {
        createdAt: same,
      });
      await detect(db, api, id);
    }

    for (const sortOrder of ["desc", "asc"] as const) {
      const all = (await api.frames.list({ sortOrder })).frames;
      expect(all.map((f) => f.bookmarkId).sort()).toEqual([...ids].sort());

      const paged = [];
      let cursor = undefined;
      do {
        const page: Awaited<ReturnType<typeof api.frames.list>> =
          await api.frames.list({ limit: 2, sortOrder, cursor });
        expect(page.frames.length).toBeGreaterThan(0);
        paged.push(...page.frames);
        cursor = page.nextCursor;
      } while (cursor);
      expect(paged).toEqual(all);
    }
    await expect(api.frames.list({ limit: 101 })).rejects.toThrow();
  });
});

describe("Frames: library scan", () => {
  test<CustomTestContext>("writes nothing without a provider or when disabled", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    await createLink(api);

    await expect(api.frames.scanLibrary()).rejects.toMatchObject({
      code: "PRECONDITION_FAILED",
    });

    await enableInference(db);
    serverConfig.inference.enableObjectDetection = false;
    try {
      await expect(api.frames.scanLibrary()).rejects.toMatchObject({
        code: "PRECONDITION_FAILED",
      });
    } finally {
      serverConfig.inference.enableObjectDetection = true;
    }

    expect(await db.query.physicalObjects.findMany()).toHaveLength(0);
    expect(objectJobs()).toEqual([]);
  });

  test<CustomTestContext>("enqueues unscanned and failed link and image Files once", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    await enableInference(db);
    const link = await createLink(api);
    const photo = await createImageFile(db, api, "photo");
    const failed = await createLink(api, "https://example.com/failed");
    const done = await createLink(api, "https://example.com/done");
    const archived = await createLink(api, "https://example.com/archived");
    await createTextFile(api);
    await createLink(apiCallers[1], "https://example.com/theirs");
    await detect(db, api, failed, { status: "failure", override: false });
    await detect(db, api, done);
    await api.bookmarks.updateBookmark({
      bookmarkId: archived,
      archived: true,
    });

    expect(await api.frames.stats()).toMatchObject({
      total: 4,
      unscanned: 3,
      pending: 0,
    });

    expect(await api.frames.scanLibrary()).toEqual({ enqueued: 3 });
    expect(objectJobs().sort()).toEqual([link, photo, failed].sort());
    expect(getTestQueueMocks().openAIEnqueue).toHaveBeenCalledWith(
      { bookmarkId: link, type: "object" },
      expect.objectContaining({ priority: 50 }),
    );
    expect(await api.frames.stats()).toMatchObject({
      total: 4,
      unscanned: 0,
      pending: 3,
    });
    expect(await api.frames.scanLibrary()).toEqual({ enqueued: 0 });
    expect(objectJobs()).toHaveLength(3);
    // The person's verdict survives
    expect(await api.frames.get({ bookmarkId: failed })).toMatchObject({
      isPhysicalObject: false,
      isOverridden: true,
    });
  });

  test<CustomTestContext>("a failing queue leaves nothing stuck", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    await enableInference(db);
    for (let i = 0; i < 3; i++) {
      await createLink(api, `https://example.com/${i}`);
    }
    getTestQueueMocks()
      .openAIEnqueue.mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("queue down"));

    await expect(api.frames.scanLibrary()).rejects.toThrow("queue down");
    expect(await api.frames.stats()).toMatchObject({
      total: 3,
      unscanned: 2,
      pending: 1,
    });
    expect(await api.frames.scanLibrary()).toEqual({ enqueued: 2 });
  });
});

describe("Frames: supplying an image", () => {
  test<CustomTestContext>("a new image for an object is looked at", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await detect(db, api, id, {});
    expect((await api.frames.stats()).frames).toEqual(0);

    await addAsset(db, api, "chosen", { bookmarkId: id });
    const before = objectJobs().length;
    await api.frames.update({
      bookmarkId: id,
      representativeImageAssetId: "chosen",
    });
    expect(objectJobs()).toHaveLength(before + 1);
    expect((await api.frames.stats()).frames).toEqual(1);
  });

  test<CustomTestContext>("an image for something else is not", async ({
    apiCallers,
    db,
  }) => {
    const api = apiCallers[0];
    const id = await createLink(api);
    await addAsset(db, api, "chosen", { bookmarkId: id });
    const before = objectJobs().length;
    await api.frames.update({
      bookmarkId: id,
      isPhysicalObject: false,
      representativeImageAssetId: "chosen",
    });
    expect(objectJobs()).toHaveLength(before);
  });
});

describe("Frames: isolation", () => {
  test<CustomTestContext>("one user cannot see or change another's", async ({
    apiCallers,
    unauthedAPICaller,
    db,
  }) => {
    const [alice, bob] = apiCallers;
    await enableInference(db);
    const id = await createImageFile(db, alice, "photo");
    await detect(db, alice, id);

    expect(await frameIds(bob)).toEqual([]);
    expect(await bob.frames.stats()).toMatchObject({
      total: 0,
      unscanned: 0,
      pending: 0,
    });
    expect(await bob.frames.scanLibrary()).toEqual({ enqueued: 0 });
    await expect(bob.frames.get({ bookmarkId: id })).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await expect(
      bob.frames.update({ bookmarkId: id, isPhysicalObject: false }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });
    expect(await frameIds(alice)).toEqual([id]);

    for (const call of [
      () => unauthedAPICaller.frames.list({}),
      () => unauthedAPICaller.frames.get({ bookmarkId: id }),
      () => unauthedAPICaller.frames.update({ bookmarkId: id }),
      () => unauthedAPICaller.frames.stats(),
      () => unauthedAPICaller.frames.scanLibrary(),
    ]) {
      await expect(call()).rejects.toMatchObject({ code: "UNAUTHORIZED" });
    }
  });
});

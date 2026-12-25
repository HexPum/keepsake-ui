import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, test, vi } from "vitest";

import { db } from "@karakeep/db";
import {
  assets,
  AssetTypes,
  bookmarkLinks,
  bookmarks,
  physicalObjects,
  users,
} from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { crawlAndParseUrl, handleAsAssetBookmark } from "./crawlAndParse";

const mocks = vi.hoisted(() => {
  // `@karakeep/db` opens its database file on import.
  process.env.DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/karakeep-crawl-test-${process.pid}`;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("node:fs").mkdirSync(process.env.DATA_DIR, { recursive: true });
  return {
    crawlPage: vi.fn(),
    parse: vi.fn(),
    downloadImage: vi.fn(),
    downloadFile: vi.fn(),
  };
});

vi.mock("@karakeep/db", async (original) => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { ...(await original<object>()), db: getInMemoryDB(true) };
});

vi.mock("@karakeep/shared-server", async (original) => ({
  ...(await original<object>()),
  AssetPreprocessingQueue: { enqueue: vi.fn() },
}));

vi.mock("@karakeep/shared/assetdb", async (original) => ({
  ...(await original<object>()),
  silentDeleteAsset: vi.fn(),
}));

vi.mock("./crawlPage", () => ({ crawlPage: mocks.crawlPage }));
vi.mock("./parseSubprocess", () => ({ runParseSubprocess: mocks.parse }));
vi.mock("./assetStorage", () => ({
  archiveWebpage: vi.fn(),
  downloadAndStoreFile: mocks.downloadFile,
  downloadAndStoreImage: mocks.downloadImage,
  storeHtmlContent: vi.fn().mockResolvedValue({ result: "not_stored" }),
  storePdf: vi.fn().mockResolvedValue(null),
  storeScreenshot: vi.fn().mockResolvedValue(null),
}));

const NO_PROXY = {
  httpProxy: undefined,
  httpsProxy: undefined,
  noProxy: undefined,
};

const PAGE_URL = "https://shop.example.com/cap";
const IMAGE_URL = "https://cdn.example.com/cap.png";

function pageImage(image: string) {
  mocks.parse.mockResolvedValue({
    metadata: { title: "A cap", image },
    readableContent: null,
    readerViewAssessment: null,
  });
}

async function recrawl(imageAssetId: string | undefined) {
  await crawlAndParseUrl({
    url: PAGE_URL,
    userId: "u",
    jobId: "job",
    bookmarkId: "a",
    oldAssets: {
      screenshotAssetId: undefined,
      pdfAssetId: undefined,
      imageAssetId,
      fullPageArchiveAssetId: undefined,
      contentAssetId: undefined,
    },
    precrawledArchiveAssetId: undefined,
    archiveFullPage: false,
    forceStorePdf: false,
    numRetriesLeft: 0,
    abortSignal: new AbortController().signal,
    runProxy: NO_PROXY,
    probeMetadataPromise: Promise.resolve(null),
  });
}

async function row() {
  return (await db.query.physicalObjects.findFirst({
    where: eq(physicalObjects.bookmarkId, "a"),
  }))!;
}

async function seed(opts: { banner: boolean; chosen?: string }) {
  await db.insert(bookmarks).values({
    id: "a",
    userId: "u",
    type: BookmarkTypes.LINK,
  });
  await db
    .insert(bookmarkLinks)
    .values({ id: "a", url: PAGE_URL, imageUrl: IMAGE_URL });
  if (opts.banner) {
    await db.insert(assets).values({
      id: "banner",
      userId: "u",
      bookmarkId: "a",
      assetType: AssetTypes.LINK_BANNER_IMAGE,
      contentType: "image/png",
      size: 100,
    });
  }
  await db.insert(physicalObjects).values({
    bookmarkId: "a",
    userId: "u",
    status: "success",
    detected: true,
    imageShowsObject: false,
    representativeImageAssetId: opts.chosen,
  });
}

function downloads(size: number) {
  mocks.downloadImage.mockResolvedValue({
    assetId: "new-banner",
    contentType: "image/png",
    size,
  });
}

beforeEach(async () => {
  vi.clearAllMocks();
  await db.delete(users);
  await db.insert(users).values({ id: "u", name: "u", email: "u@test.com" });
  mocks.crawlPage.mockResolvedValue({
    htmlContent: "<html></html>",
    screenshot: undefined,
    pdf: undefined,
    statusCode: 200,
    url: PAGE_URL,
  });
  mocks.downloadImage.mockResolvedValue(null);
  pageImage(IMAGE_URL);
});

describe("a recrawl and the Representative Image", () => {
  test("moves a chosen banner to its replacement", async () => {
    await seed({ banner: true, chosen: "banner" });
    downloads(100);

    await recrawl("banner");

    expect(await row()).toMatchObject({
      representativeImageAssetId: "new-banner",
      // The same image again: what the model said about it still holds
      imageShowsObject: false,
    });
  });

  test("forgets the verdict about a banner that changed", async () => {
    await seed({ banner: true });
    downloads(200);
    await recrawl("banner");
    expect((await row()).imageShowsObject).toBeNull();
  });

  test("forgets the verdict when the external image changes", async () => {
    await seed({ banner: false });
    pageImage("https://cdn.example.com/other.png");
    await recrawl(undefined);
    expect((await row()).imageShowsObject).toBeNull();
  });

  test("keeps the verdict when the external image stays", async () => {
    await seed({ banner: false });
    await recrawl(undefined);
    expect((await row()).imageShowsObject).toBe(false);
  });

  test("keeps the verdict when the banner stays, whatever the page names", async () => {
    await seed({ banner: true });
    pageImage("https://cdn.example.com/cap.png?v=2");
    await recrawl("banner");
    expect((await row()).imageShowsObject).toBe(false);
  });

  test("forgets the verdict when the link turns out to be an image", async () => {
    await seed({ banner: true });
    mocks.downloadFile.mockResolvedValue({
      assetId: "file",
      contentType: "image/png",
      size: 1,
    });
    await handleAsAssetBookmark(
      PAGE_URL,
      "image",
      "u",
      "job",
      "a",
      new AbortController().signal,
      NO_PROXY,
    );
    expect((await row()).imageShowsObject).toBeNull();
  });
});

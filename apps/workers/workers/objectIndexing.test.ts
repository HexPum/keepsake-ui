import { beforeEach, describe, expect, test, vi } from "vitest";

import { db } from "@karakeep/db";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  physicalObjects,
  users,
} from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { AssetPreprocessingWorker } from "./assetPreprocessingWorker";
import { EmbeddingsWorker } from "./embeddingsWorker";
import { SearchIndexingWorker } from "./searchWorker";

const mocks = vi.hoisted(() => {
  // `@karakeep/db` opens its database file on import.
  process.env.DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/karakeep-indexing-test-${process.pid}`;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("node:fs").mkdirSync(process.env.DATA_DIR, { recursive: true });
  return {
    openAIEnqueue: vi.fn(),
    addDocuments: vi.fn(),
    embed: vi.fn(),
    runners: {} as Record<string, (job: unknown) => Promise<unknown>>,
  };
});

vi.mock("@karakeep/db", async (original) => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { ...(await original<object>()), db: getInMemoryDB(true) };
});

vi.mock("@karakeep/shared-server", async (original) => ({
  ...(await original<object>()),
  OpenAIQueue: { name: "openai", enqueue: mocks.openAIEnqueue },
  EmbeddingsQueue: { name: "embeddings", enqueue: vi.fn() },
  SearchIndexingQueue: { name: "search", enqueue: vi.fn() },
  AssetPreprocessingQueue: { name: "preprocessing", enqueue: vi.fn() },
  triggerSearchReindex: vi.fn(),
}));

vi.mock("@karakeep/shared/assetdb", async (original) => ({
  ...(await original<object>()),
  readAsset: vi.fn().mockResolvedValue({
    asset: Buffer.from("image"),
    metadata: { contentType: "image/png" },
  }),
}));

vi.mock("@karakeep/shared/search", async (original) => ({
  ...(await original<object>()),
  getSearchClient: () => Promise.resolve({ addDocuments: mocks.addDocuments }),
}));

vi.mock("@karakeep/shared/vectorStore", async (original) => ({
  ...(await original<object>()),
  getVectorStoreClient: () => Promise.resolve({}),
}));

vi.mock("@karakeep/shared/inference", async (original) => ({
  ...(await original<object>()),
  EmbeddingClientFactory: {
    build: () => ({ generateEmbeddingFromText: mocks.embed }),
  },
}));

vi.mock("@karakeep/shared/queueing", async (original) => ({
  ...(await original<object>()),
  getQueueClient: () =>
    Promise.resolve({
      createRunner: (
        queue: { name: string },
        funcs: { run: (job: unknown) => Promise<unknown> },
      ) => {
        mocks.runners[queue.name] = funcs.run;
        return {};
      },
    }),
}));

const USER = "user1";
const SEARCH_TEXT = "cap, Acme, teal, wool";

beforeEach(async () => {
  vi.clearAllMocks();
  serverConfig.inference.enableObjectDetection = true;
  serverConfig.embedding.enableAutoIndexing = true;
  serverConfig.ocr.langs = [""];
  serverConfig.ocr.useLLM = false;
  mocks.embed.mockResolvedValue({ embeddings: [[0.1]] });
  await db.delete(users);
  await db.insert(users).values({ id: USER, name: "u", email: "u@test.com" });
  await db.insert(bookmarks).values([
    { id: "link", userId: USER, type: BookmarkTypes.LINK },
    { id: "image", userId: USER, type: BookmarkTypes.ASSET },
  ]);
  await db
    .insert(bookmarkLinks)
    .values({ id: "link", url: "https://example.com" });
  await db.insert(bookmarkAssets).values({
    id: "image",
    assetType: "image",
    assetId: "asset",
    metadata: '{"a":1}',
  });
  await SearchIndexingWorker.build();
  await EmbeddingsWorker.build();
  await AssetPreprocessingWorker.build();
});

async function addProfile(
  bookmarkId: string,
  values: Partial<typeof physicalObjects.$inferInsert>,
) {
  await db.insert(physicalObjects).values({
    bookmarkId,
    userId: USER,
    profile: {
      category: "cap",
      brand: "Acme",
      colours: ["teal"],
      materials: ["wool"],
      form: null,
      features: [],
    },
    ...values,
  });
}

async function indexed(bookmarkId: string) {
  await mocks.runners.search({
    id: "1",
    data: { bookmarkId, type: "index" },
    runNumber: 0,
  });
  return mocks.addDocuments.mock.lastCall![0][0];
}

async function embedded(bookmarkId: string) {
  await mocks.runners.embeddings({
    id: "1",
    data: { bookmarkId, type: "embed", runTaggingOnComplete: false },
  });
  return mocks.embed.mock.lastCall![0][0] as string;
}

describe("the Object Profile", () => {
  test("is indexed and embedded for a Physical Object", async () => {
    await addProfile("link", { detected: true });
    await addProfile("image", { override: true });

    expect((await indexed("link")).metadata).toBe(SEARCH_TEXT);
    expect((await indexed("image")).metadata).toBe(`{"a":1}\n${SEARCH_TEXT}`);
    expect(await embedded("link")).toContain(`Object: ${SEARCH_TEXT}`);
  });

  test("is left out when the person says it is no object", async () => {
    await addProfile("link", { detected: true, override: false });

    expect((await indexed("link")).metadata).toBeUndefined();
    expect(await embedded("link")).not.toContain("Object:");
  });
});

describe("asset preprocessing", () => {
  async function preprocess() {
    await mocks.runners.preprocessing({
      id: "1",
      data: { bookmarkId: "image", fixMode: false },
      priority: 3,
    });
  }

  test("enqueues object detection for an image", async () => {
    await preprocess();
    expect(mocks.openAIEnqueue).toHaveBeenCalledWith(
      { bookmarkId: "image", type: "object" },
      { priority: 3, groupId: USER },
    );
  });

  test("does not while the feature is off", async () => {
    serverConfig.inference.enableObjectDetection = false;
    await preprocess();
    expect(mocks.openAIEnqueue).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: "object" }),
      expect.anything(),
    );
  });
});

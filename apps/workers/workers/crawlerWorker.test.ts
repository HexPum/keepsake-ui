import { beforeEach, describe, expect, test, vi } from "vitest";

import { db } from "@karakeep/db";
import { bookmarks, users } from "@karakeep/db/schema";
import serverConfig from "@karakeep/shared/config";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";

import { enqueuePostCrawlJobs } from "./crawlerWorker";

const mocks = vi.hoisted(() => {
  // `@karakeep/db` opens its database file on import.
  process.env.DATA_DIR = `${process.env.TMPDIR ?? "/tmp"}/karakeep-postcrawl-test-${process.pid}`;
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  require("node:fs").mkdirSync(process.env.DATA_DIR, { recursive: true });
  return { openAIEnqueue: vi.fn() };
});

vi.mock("@karakeep/db", async (original) => {
  const { getInMemoryDB } = await import("@karakeep/db/drizzle");
  return { ...(await original<object>()), db: getInMemoryDB(true) };
});

vi.mock("@karakeep/shared-server", async (original) => ({
  ...(await original<object>()),
  OpenAIQueue: { enqueue: mocks.openAIEnqueue },
  EmbeddingsQueue: { enqueue: vi.fn() },
  VideoWorkerQueue: { enqueue: vi.fn() },
  triggerSearchReindex: vi.fn(),
}));

async function crawled(runInference?: boolean) {
  const job = { data: { bookmarkId: "a", runInference }, priority: 3 };
  await enqueuePostCrawlJobs(
    job as Parameters<typeof enqueuePostCrawlJobs>[0],
    "a",
    "u",
    "https://shop.example.com/cap",
  );
}

function objectJobs() {
  return mocks.openAIEnqueue.mock.calls.filter(
    ([payload]) => payload.type === "object",
  );
}

async function status() {
  return (await db.query.physicalObjects.findFirst())?.status;
}

beforeEach(async () => {
  vi.clearAllMocks();
  serverConfig.inference.enableObjectDetection = true;
  await db.delete(users);
  await db.insert(users).values({ id: "u", name: "u", email: "u@test.com" });
  await db
    .insert(bookmarks)
    .values({ id: "a", userId: "u", type: BookmarkTypes.LINK });
});

describe("object detection after a crawl", () => {
  test("is enqueued, with the File marked pending", async () => {
    await crawled();
    expect(objectJobs()).toEqual([
      [
        { bookmarkId: "a", type: "object" },
        { priority: 3, groupId: "u" },
      ],
    ]);
    expect(await status()).toBe("pending");
  });

  test("is left out when the crawl runs no inference", async () => {
    await crawled(false);
    expect(objectJobs()).toEqual([]);
    expect(await status()).toBeUndefined();
  });

  test("is left out while the feature is disabled", async () => {
    serverConfig.inference.enableObjectDetection = false;
    await crawled();
    expect(objectJobs()).toEqual([]);
    expect(await status()).toBeUndefined();
  });

  test("does not fail the crawl when it cannot be enqueued", async () => {
    mocks.openAIEnqueue.mockImplementation(async (payload) => {
      if (payload.type === "object") {
        throw new Error("queue down");
      }
    });
    await expect(crawled()).resolves.toBeUndefined();
    expect(await status()).toBe("failure");
  });
});

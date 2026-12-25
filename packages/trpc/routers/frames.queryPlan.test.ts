import { beforeEach, describe, expect, test } from "vitest";

import { getInMemoryDB } from "@karakeep/db/drizzle";

import { FramesRepo } from "../models/frames.repo";
import { NoticesRepo } from "../models/notices.repo";

// Asserted on the query plan, as a time limit would be flaky. Without ANALYZE,
// which nothing runs, the plan does not depend on the amount of data.

let db: ReturnType<typeof getInMemoryDB>;

beforeEach(() => {
  db = getInMemoryDB(true);
});

function explain(statement: string): { parent: number; detail: string }[] {
  const parameters = statement.split("?").length - 1;
  return db.$client
    .prepare(`explain query plan ${statement}`)
    .all(...Array<null>(parameters).fill(null)) as {
    parent: number;
    detail: string;
  }[];
}

async function plansOf(run: () => Promise<unknown>) {
  const client = db.$client;
  const prepare = client.prepare;
  const statements: string[] = [];
  client.prepare = ((statement: string) => {
    statements.push(statement);
    return prepare.call(client, statement);
  }) as typeof prepare;
  try {
    await run();
  } finally {
    client.prepare = prepare;
  }
  return statements.map(explain);
}

describe("Frames and notice queries", () => {
  test("never look assets up by user", async () => {
    const frames = new FramesRepo(db);
    const notices = new NoticesRepo(db);
    const plans = await plansOf(async () => {
      await frames.list("u", { limit: 40, sortOrder: "desc" });
      await frames.get("b");
      await frames.stats("u");
      await notices.list("u", null, 30);
      await notices.count("u");
      await notices.dismissAll("u");
    });

    expect(plans.length).toBeGreaterThanOrEqual(7);
    const steps = plans.flat().map((step) => step.detail);
    expect(
      steps.filter((s) => /assets_userId_idx|SCAN assets/.test(s)),
    ).toEqual([]);
    expect(steps.some((s) => s.includes("assets_bookmarkId_idx"))).toBe(true);
  });

  test("list walks Files in order, so it can stop at the limit", async () => {
    for (const sortOrder of ["asc", "desc"] as const) {
      const [plan] = await plansOf(() =>
        new FramesRepo(db).list("u", { limit: 40, sortOrder }),
      );
      expect(
        plan.filter((s) => s.parent === 0 && s.detail.includes("TEMP B-TREE")),
      ).toEqual([]);
    }
  });

  test("an asset delete does not scan the Physical Objects", () => {
    // What the "set null" foreign key has to look up
    const [step] = explain(
      "select 1 from physicalObjects where representativeImageAssetId = ?",
    );
    expect(step.detail).toContain(
      "physicalObjects_representativeImageAssetId_idx",
    );
  });
});

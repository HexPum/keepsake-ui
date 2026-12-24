import { describe, expect, it } from "vitest";

import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";

import {
  applyObjectToggle,
  eligibleImageAssets,
  isWebUrl,
  normaliseShopUrl,
  objectSourceSignature,
} from "./object";

describe("normaliseShopUrl", () => {
  it.each([
    ["https://shop.example/p?id=1", "https://shop.example/p?id=1"],
    ["  HTTP://example.com/a  ", "HTTP://example.com/a"],
    ["example.com", "https://example.com"],
    ["www.example.com/chair", "https://www.example.com/chair"],
    ["example.com:8080/x", "https://example.com:8080/x"],
    ["http://localhost:3000/a", "http://localhost:3000/a"],
  ])("accepts %s", (input, expected) => {
    expect(normaliseShopUrl(input)).toBe(expected);
  });

  it.each([
    "",
    "   ",
    "chair",
    "a chair.com",
    "javascript:alert(1)",
    "javascript:1",
    "data:text/html,x",
    "mailto:a@example.com",
    "ftp://example.com",
    "//example.com",
    "/path.html",
    "user@example.com",
    "https://",
  ])("refuses %j", (input) => {
    expect(normaliseShopUrl(input)).toBeNull();
  });

  it("only treats http and https as links", () => {
    expect(isWebUrl("https://a.example")).toBe(true);
    expect(isWebUrl("javascript:alert(1)")).toBe(false);
  });
});

function bookmark(
  content: unknown,
  assets: { id: string; assetType: string; fileName?: string }[],
) {
  return { content, assets } as unknown as ZBookmark;
}

describe("eligibleImageAssets", () => {
  const assets = [
    { id: "banner", assetType: "bannerImage" },
    { id: "upload", assetType: "userUploaded", fileName: "chair.JPG" },
    { id: "nameless", assetType: "userUploaded" },
    { id: "doc", assetType: "userUploaded", fileName: "manual.pdf" },
    { id: "clip", assetType: "userUploaded", fileName: "clip.webm" },
    { id: "zip", assetType: "userUploaded", fileName: "all.zip" },
    { id: "shot", assetType: "screenshot" },
    { id: "assetShot", assetType: "assetScreenshot" },
    { id: "pdf", assetType: "pdf" },
    { id: "video", assetType: "video" },
    { id: "archive", assetType: "fullPageArchive" },
    { id: "pre", assetType: "precrawledArchive" },
    { id: "html", assetType: "linkHtmlContent" },
    { id: "own", assetType: "bookmarkAsset" },
  ];
  const ids = (content: unknown) =>
    eligibleImageAssets(bookmark(content, assets)).map((a) => a.id);

  it("keeps attached images only", () => {
    expect(ids({ type: BookmarkTypes.LINK })).toEqual([
      "banner",
      "upload",
      "nameless",
    ]);
  });

  it("includes an image File's own image but not a PDF File's", () => {
    expect(ids({ type: BookmarkTypes.ASSET, assetType: "image" })).toContain(
      "own",
    );
    expect(ids({ type: BookmarkTypes.ASSET, assetType: "pdf" })).not.toContain(
      "own",
    );
  });
});

describe("objectSourceSignature", () => {
  const link = { type: BookmarkTypes.LINK, url: "https://a.example" };
  const one = [{ id: "a", assetType: "bannerImage" }];

  it("changes with attachments and the crawl, not with their order", () => {
    const two = [...one, { id: "b", assetType: "userUploaded" }];
    const base = objectSourceSignature(bookmark(link, two));
    expect(objectSourceSignature(bookmark(link, [...two].reverse()))).toBe(
      base,
    );
    expect(objectSourceSignature(bookmark(link, one))).not.toBe(base);
    expect(
      objectSourceSignature(bookmark({ ...link, crawlStatus: "failure" }, two)),
    ).not.toBe(base);
  });
});

describe("applyObjectToggle", () => {
  it("records the person's verdict", () => {
    const state = {
      bookmarkId: "1",
      isPhysicalObject: false,
      isOverridden: false,
    } as Parameters<typeof applyObjectToggle>[0];
    expect(applyObjectToggle(state, true)).toMatchObject({
      isPhysicalObject: true,
      isOverridden: true,
    });
    expect(state.isPhysicalObject).toBe(false);
  });
});

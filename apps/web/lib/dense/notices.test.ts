import { describe, expect, it } from "vitest";

import en from "@/lib/i18n/locales/en/translation.json";

import { zNoticeKindSchema } from "@karakeep/shared/types/frames";

import {
  focusTarget,
  NOTICE_KIND_LABEL_KEYS,
  noticeKey,
  noticeTitle,
} from "./notices";

describe("notice labelling", () => {
  it("has a translated label for every kind", () => {
    for (const kind of zNoticeKindSchema.options) {
      expect(NOTICE_KIND_LABEL_KEYS[kind]).toBe(`notices.kind.${kind}`);
      expect(en.notices.kind[kind]).toBeTruthy();
    }
  });

  it("tells a File's notices apart", () => {
    expect(noticeKey({ bookmarkId: "1", kind: "missing_image" })).not.toBe(
      noticeKey({ bookmarkId: "1", kind: "failed_crawl" }),
    );
  });

  it("falls back from title to URL to a placeholder", () => {
    expect(noticeTitle({ title: "Chair", url: "u" }, "Untitled")).toBe("Chair");
    expect(noticeTitle({ title: " ", url: "u" }, "Untitled")).toBe("u");
    expect(noticeTitle({ title: null, url: null }, "Untitled")).toBe(
      "Untitled",
    );
  });
});

describe("focusTarget", () => {
  it("stays on the entry that had focus", () => {
    expect(focusTarget(["a", "b"], { key: "b", index: 0 })).toBe("b");
  });
  it("takes the entry now in its place, or the last one", () => {
    expect(focusTarget(["a", "c"], { key: "b", index: 1 })).toBe("c");
    expect(focusTarget(["a"], { key: "b", index: 1 })).toBe("a");
  });
  it("has no target in an empty list", () => {
    expect(focusTarget([], { key: "a", index: 0 })).toBeNull();
  });
});

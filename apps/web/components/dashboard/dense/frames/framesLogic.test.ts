import { describe, expect, it } from "vitest";

import type { ZFrame } from "@karakeep/shared/types/frames";

import {
  countVisibleFrames,
  FRAMES_POLL_INTERVAL_MS,
  frameImageKey,
  frameImageSrc,
  frameName,
  framesPollInterval,
  isScanAvailable,
} from "./framesLogic";

const frame = (overrides: Partial<ZFrame> = {}): ZFrame => ({
  bookmarkId: "b1",
  title: "Cap",
  createdAt: new Date(0),
  imageAssetId: "a1",
  imageUrl: null,
  ...overrides,
});

describe("frameImageSrc", () => {
  it("serves stored assets through the asset route", () => {
    expect(frameImageSrc(frame())).toBe("/api/assets/a1");
  });

  it("uses an external image as is", () => {
    const external = frame({
      imageAssetId: null,
      imageUrl: "https://example.com/cap.jpg",
    });
    expect(frameImageSrc(external)).toBe("https://example.com/cap.jpg");
  });
});

describe("failed images", () => {
  it("does not count a File whose image failed", () => {
    const frames = [frame(), frame({ bookmarkId: "b2" })];
    const failed = new Set([frameImageKey(frames[0])]);
    expect(countVisibleFrames(frames, failed)).toBe(1);
  });

  it("shows the File again once it has a different image", () => {
    const failed = new Set([frameImageKey(frame())]);
    expect(countVisibleFrames([frame({ imageAssetId: "a2" })], failed)).toBe(1);
  });
});

describe("frameName", () => {
  it("is the title, or the fallback when there is none", () => {
    expect(frameName("Cap", "Untitled")).toBe("Cap");
    expect(frameName(null, "Untitled")).toBe("Untitled");
    expect(frameName("  ", "Untitled")).toBe("Untitled");
  });
});

describe("framesPollInterval", () => {
  it("polls only while Files are pending", () => {
    expect(framesPollInterval(undefined)).toBe(false);
    expect(framesPollInterval(0)).toBe(false);
    expect(framesPollInterval(3)).toBe(FRAMES_POLL_INTERVAL_MS);
  });
});

describe("isScanAvailable", () => {
  it("needs the feature on and the server not to have refused", () => {
    expect(isScanAvailable({ enableObjectDetection: true }, false)).toBe(true);
    expect(isScanAvailable({ enableObjectDetection: false }, false)).toBe(
      false,
    );
    expect(isScanAvailable({ enableObjectDetection: true }, true)).toBe(false);
  });
});

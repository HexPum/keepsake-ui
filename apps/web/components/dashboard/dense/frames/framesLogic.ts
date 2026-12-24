import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";
import type { ZFrame } from "@karakeep/shared/types/frames";

/** How often stats and the grid are refetched while Files are being scanned. */
export const FRAMES_POLL_INTERVAL_MS = 5_000;

export function frameImageSrc(
  frame: Pick<ZFrame, "imageAssetId" | "imageUrl">,
): string | null {
  if (frame.imageAssetId) {
    return getAssetUrl(frame.imageAssetId);
  }
  return frame.imageUrl;
}

/**
 * Identifies one image of one File, so that a File whose image failed comes
 * back once it is given a different one.
 */
export function frameImageKey(frame: ZFrame): string {
  return `${frame.bookmarkId} ${frameImageSrc(frame) ?? ""}`;
}

export function countVisibleFrames(
  frames: ZFrame[],
  failedImages: ReadonlySet<string>,
): number {
  return frames.filter(
    (frame) =>
      frameImageSrc(frame) !== null && !failedImages.has(frameImageKey(frame)),
  ).length;
}

/** The accessible name of a tile. */
export function frameName(title: string | null, fallback: string): string {
  return title?.trim() || fallback;
}

export function framesPollInterval(
  pending: number | undefined,
): number | false {
  return pending && pending > 0 ? FRAMES_POLL_INTERVAL_MS : false;
}

/**
 * Only the server knows whether a provider is configured (it can be set in the
 * admin settings, which the client config does not reflect), so that case is
 * learnt from the scan being refused with PRECONDITION_FAILED.
 */
export function isScanAvailable(
  inference: { enableObjectDetection: boolean },
  wasRefused: boolean,
): boolean {
  return inference.enableObjectDetection && !wasRefused;
}

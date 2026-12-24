import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import type { ZPhysicalObject } from "@karakeep/shared/types/frames";

/**
 * Turns what a person typed into a Shop URL, or null if it isn't a web
 * address. A bare domain is prefixed with https://.
 */
export function normaliseShopUrl(input: string): string | null {
  const value = input.trim();
  if (!value || /\s/.test(value)) {
    return null;
  }
  const hasWebScheme = /^https?:\/\//i.test(value);
  // "example.com:8080" looks like a scheme too, so a port doesn't count as one
  if (!hasWebScheme && /^(\/|[a-z][a-z0-9+.-]*:(?!\d))/i.test(value)) {
    return null;
  }
  const candidate = hasWebScheme ? value : `https://${value}`;
  try {
    const url = new URL(candidate);
    if (
      !hasWebScheme &&
      (url.username || url.password || !url.hostname.includes("."))
    ) {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

export function isWebUrl(value: string): boolean {
  return /^https?:\/\//i.test(value);
}

const NON_IMAGE_EXTENSION =
  /\.(pdf|mp4|m4v|webm|mkv|mov|avi|mp3|wav|zip|gz|tar|rar|7z|html?|mhtml|txt|json|csv)$/i;

/**
 * The attachments that can be chosen as the Representative Image. The client
 * only knows an upload's file name, not its content type, so the picker also
 * drops thumbnails that fail to load.
 */
export function eligibleImageAssets(bookmark: ZBookmark): ZBookmark["assets"] {
  return bookmark.assets.filter((asset) => {
    switch (asset.assetType) {
      case "bannerImage":
        return true;
      case "userUploaded":
        return !NON_IMAGE_EXTENSION.test(asset.fileName ?? "");
      case "bookmarkAsset":
        return (
          bookmark.content.type === BookmarkTypes.ASSET &&
          bookmark.content.assetType === "image"
        );
      default:
        return false;
    }
  });
}

/** Changes whenever something that decides `frames.get` changes on the File. */
export function objectSourceSignature(bookmark: ZBookmark): string {
  const link =
    bookmark.content.type === BookmarkTypes.LINK ? bookmark.content : null;
  return JSON.stringify([
    bookmark.assets.map((a) => a.id).sort(),
    link?.url,
    link?.imageUrl,
    link?.crawlStatus,
  ]);
}

export function applyObjectToggle(
  state: ZPhysicalObject,
  isPhysicalObject: boolean,
): ZPhysicalObject {
  return { ...state, isPhysicalObject, isOverridden: true };
}

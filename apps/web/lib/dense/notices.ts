import type { ZNotice, ZNoticeKind } from "@karakeep/shared/types/frames";

export const NOTICE_KIND_LABEL_KEYS = {
  missing_image: "notices.kind.missing_image",
  missing_shop_url: "notices.kind.missing_shop_url",
  failed_crawl: "notices.kind.failed_crawl",
} as const satisfies Record<ZNoticeKind, string>;

/** One File can have several notices, so the kind is part of the identity. */
export function noticeKey(notice: Pick<ZNotice, "bookmarkId" | "kind">) {
  return `${notice.bookmarkId}:${notice.kind}`;
}

export function noticeTitle(
  notice: Pick<ZNotice, "title" | "url">,
  fallback: string,
) {
  return notice.title?.trim() || notice.url || fallback;
}

/**
 * Which entry should take focus: the one that had it, else whatever now sits
 * in its place. Null means the list is empty.
 */
export function focusTarget(
  keys: string[],
  previous: { key: string; index: number },
): string | null {
  if (keys.includes(previous.key)) {
    return previous.key;
  }
  return keys[Math.min(previous.index, keys.length - 1)] ?? null;
}

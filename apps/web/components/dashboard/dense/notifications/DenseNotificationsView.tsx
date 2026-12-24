"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { DenseConfirmDialog } from "@/components/dashboard/dense/tags/DenseConfirmDialog";
import { formatSavedAgo, getDomainFromUrl } from "@/lib/dense/format";
import {
  focusTarget,
  NOTICE_KIND_LABEL_KEYS,
  noticeKey,
  noticeTitle,
} from "@/lib/dense/notices";
import { useInvalidateObjects } from "@/lib/hooks/useInvalidateObjects";
import { useNoticeCount } from "@/lib/hooks/useNoticeCount";
import { useTranslation } from "@/lib/i18n/client";
import { useInfiniteQuery, useMutation } from "@tanstack/react-query";
import { RefreshCw, X } from "lucide-react";
import { useInView } from "react-intersection-observer";
import { toast } from "sonner";

import { useRecrawlBookmark } from "@karakeep/shared-react/hooks/bookmarks";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZNotice } from "@karakeep/shared/types/frames";

const PATH = "/dashboard/notifications";
// How long, and how often, to look for the outcome of a recrawl
const RECRAWL_WAIT_MS = 2 * 60 * 1000;
const RECRAWL_POLL_MS = 5000;

const BUTTON =
  "border-k-border bg-k-surface-1 text-k-fg-muted hover:text-k-fg flex h-[28px] flex-none items-center justify-center gap-[6px] rounded-[8px] border px-[10px] text-[12px] aria-disabled:opacity-50";

export function DenseNotificationsView() {
  const { t } = useTranslation();
  const api = useTRPC();
  const pathname = usePathname();
  const invalidateObjects = useInvalidateObjects();
  const { count, refetch: refetchCount } = useNoticeCount();
  const [confirmOpen, setConfirmOpen] = useState(false);
  // Recrawls still waiting for their outcome, by noticeKey
  const [recrawls, setRecrawls] = useState<Record<string, true>>({});
  const forgetRecrawl = (key: string) =>
    setRecrawls(({ [key]: _, ...rest }) => rest);

  const {
    data,
    isPending,
    isError,
    refetch,
    hasNextPage,
    fetchNextPage,
    isFetchingNextPage,
  } = useInfiniteQuery(
    api.notices.list.infiniteQueryOptions(
      {},
      {
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
        refetchOnMount: "always",
        refetchInterval: (query) =>
          query.state.data?.pages.some((page) =>
            page.notices.some((notice) => noticeKey(notice) in recrawls),
          )
            ? RECRAWL_POLL_MS
            : false,
      },
    ),
  );
  const notices = data?.pages.flatMap((page) => page.notices) ?? [];
  const keys = notices.map(noticeKey);
  const keyList = keys.join(" ");

  // An entry can leave the list without a mutation here, so recount with it
  const previousKeyList = useRef(keyList);
  useEffect(() => {
    if (previousKeyList.current && previousKeyList.current !== keyList) {
      void refetchCount();
    }
    previousKeyList.current = keyList;
  }, [keyList, refetchCount]);

  const { ref: loadMoreRef, inView } = useInView();
  useEffect(() => {
    if (inView && hasNextPage && !isFetchingNextPage && !isError) {
      fetchNextPage();
    }
  }, [inView, hasNextPage, isFetchingNextPage, isError, fetchNextPage]);

  // Focus must not drop to <body> when the entry that held it goes away,
  // whether it was dismissed here or fixed in the File's modal.
  const headingRef = useRef<HTMLHeadingElement>(null);
  const linkRefs = useRef(new Map<string, HTMLAnchorElement>());
  const lastFocused = useRef<{ key: string; index: number } | null>(null);
  const keysRef = useRef(keys);
  keysRef.current = keys;
  const remember = (key: string) => {
    lastFocused.current = { key, index: keysRef.current.indexOf(key) };
  };
  const restoreFocus = useCallback(() => {
    const previous = lastFocused.current;
    if (!previous || document.activeElement !== document.body) return;
    const key = focusTarget(keysRef.current, previous);
    const element = key ? linkRefs.current.get(key) : headingRef.current;
    element?.focus();
  }, []);

  useEffect(() => {
    const previous = lastFocused.current;
    if (previous && !keysRef.current.includes(previous.key)) {
      restoreFocus();
    }
  }, [keyList, restoreFocus]);

  // Closing the File's modal: let the dialog give focus back first
  useEffect(() => {
    if (pathname !== PATH) return;
    const timeout = setTimeout(restoreFocus, 100);
    return () => clearTimeout(timeout);
  }, [pathname, restoreFocus]);

  const onError = () => toast.error(t("notices.action_failed"));
  const { mutate: dismiss, isPending: isDismissing } = useMutation(
    api.notices.dismiss.mutationOptions({
      onSuccess: invalidateObjects,
      onError,
    }),
  );
  const { mutate: dismissAll, isPending: isDismissingAll } = useMutation(
    api.notices.dismissAll.mutationOptions({
      onSuccess: () => {
        invalidateObjects();
        setConfirmOpen(false);
      },
      onError,
    }),
  );
  const { mutate: recrawl } = useRecrawlBookmark({
    onSuccess: () => {
      toast.success(t("notices.recrawl_queued"));
      invalidateObjects();
    },
    onError,
  });

  const isEmpty = !isPending && !isError && notices.length === 0;

  const actions = (notice: ZNotice, key: string, title: string) => {
    const queued = key in recrawls;
    return (
      <div className="flex flex-none items-center gap-[6px]">
        {notice.kind === "failed_crawl" && (
          <button
            type="button"
            aria-label={t("notices.recrawl_entry", { title })}
            aria-disabled={queued || undefined}
            onClick={() => {
              remember(key);
              if (queued) return;
              setRecrawls((r) => ({ ...r, [key]: true }));
              // Offered again if it is still failing after a while
              setTimeout(() => forgetRecrawl(key), RECRAWL_WAIT_MS);
              recrawl(
                { bookmarkId: notice.bookmarkId },
                { onError: () => forgetRecrawl(key) },
              );
            }}
            className={BUTTON}
          >
            <RefreshCw size={13} aria-hidden />
            {queued ? t("notices.queued") : t("notices.recrawl")}
          </button>
        )}
        <button
          type="button"
          aria-label={t("notices.dismiss_entry", {
            title,
            kind: t(NOTICE_KIND_LABEL_KEYS[notice.kind]),
          })}
          title={t("notices.dismiss")}
          aria-disabled={isDismissing || undefined}
          onClick={() => {
            remember(key);
            if (isDismissing) return;
            dismiss({ bookmarkId: notice.bookmarkId, kind: notice.kind });
          }}
          className={BUTTON}
        >
          <X size={13} aria-hidden />
        </button>
      </div>
    );
  };

  return (
    <>
      <DenseConfirmDialog
        open={confirmOpen}
        title={t("notices.dismiss_all_title")}
        description={t("notices.dismiss_all_description")}
        confirmLabel={t("notices.dismiss_all")}
        cancelLabel={t("notices.cancel")}
        pendingLabel={t("notices.working")}
        pending={isDismissingAll}
        onOpenChange={setConfirmOpen}
        onConfirm={() => dismissAll()}
      />
      <div className="-m-4 flex flex-col">
        <div className="flex w-full max-w-[900px] flex-col">
          <div className="flex items-center gap-[14px] px-[22px] pb-[12px] pt-[15px]">
            <div className="flex flex-col gap-[3px]">
              <h1
                ref={headingRef}
                tabIndex={-1}
                className="text-k-section-label text-[15px] font-semibold uppercase tracking-[0.06em]"
              >
                {t("notices.title")}
              </h1>
              <p className="font-k-mono text-k-fg-dim text-[11.5px]">
                {isPending
                  ? t("notices.loading")
                  : t("notices.open_count", { count })}
              </p>
            </div>
            {/* Stays mounted, so the dialog has somewhere to return focus */}
            <button
              type="button"
              aria-disabled={notices.length === 0 || undefined}
              onClick={() => {
                if (notices.length > 0) setConfirmOpen(true);
              }}
              className={`${BUTTON} ml-auto`}
            >
              {t("notices.dismiss_all")}
            </button>
          </div>

          {isError && (
            <div
              role="alert"
              className="text-k-fg-muted flex items-center gap-[10px] px-[22px] py-[14px] text-[12.5px]"
            >
              <span>{t("notices.load_failed")}</span>
              <button
                type="button"
                onClick={() => refetch()}
                className={BUTTON}
              >
                {t("notices.retry")}
              </button>
            </div>
          )}
          {isEmpty && (
            <p className="text-k-fg-muted px-[22px] py-[14px] text-[12.5px]">
              {t("notices.empty")}
            </p>
          )}

          <ul className="flex flex-col">
            {notices.map((notice) => {
              const key = noticeKey(notice);
              const title = noticeTitle(notice, t("notices.untitled"));
              return (
                <li
                  key={key}
                  onFocus={() => remember(key)}
                  className="border-k-border-soft flex flex-wrap items-center gap-x-[14px] gap-y-[8px] border-b px-[22px] py-[12px]"
                >
                  <div className="flex min-w-0 flex-1 basis-[220px] flex-col gap-[3px]">
                    <span className="font-k-mono text-k-accent text-[10px] font-medium uppercase tracking-[0.08em]">
                      {t(NOTICE_KIND_LABEL_KEYS[notice.kind])}
                    </span>
                    <Link
                      ref={(element) => {
                        if (element) linkRefs.current.set(key, element);
                        else linkRefs.current.delete(key);
                      }}
                      href={`/dashboard/preview/${notice.bookmarkId}`}
                      onClick={() => remember(key)}
                      className="text-k-fg truncate text-[13px] hover:underline"
                    >
                      {title}
                    </Link>
                    <span className="font-k-mono text-k-fg-dim truncate text-[11px]">
                      {notice.url && <>{getDomainFromUrl(notice.url)} · </>}
                      {formatSavedAgo(notice.createdAt)}
                    </span>
                  </div>
                  {actions(notice, key, title)}
                </li>
              );
            })}
          </ul>
          {hasNextPage && (
            <button
              ref={loadMoreRef}
              type="button"
              onClick={() => fetchNextPage()}
              aria-disabled={isFetchingNextPage || undefined}
              className="font-k-mono text-k-fg-dim hover:text-k-fg-muted self-center px-[18px] py-[14px] text-[11px] uppercase tracking-[0.06em]"
            >
              {isFetchingNextPage
                ? t("notices.loading")
                : t("notices.load_more")}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import { useClientConfig } from "@/lib/clientConfig";
import { useTranslation } from "@/lib/i18n/client";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { Loader2, ScanSearch } from "lucide-react";
import Masonry from "react-masonry-css";
import { useInView } from "react-intersection-observer";

import { invalidateFramesQueries } from "@karakeep/shared-react/hooks/frames-invalidation";
import { useTRPC } from "@karakeep/shared-react/trpc";

import { FrameTile } from "./FrameTile";
import {
  countVisibleFrames,
  frameImageKey,
  frameImageSrc,
  frameName,
  framesPollInterval,
  isScanAvailable,
} from "./framesLogic";

// react-masonry-css breakpoints are maximum window widths
const COLUMNS = { default: 5, 1400: 4, 1100: 3, 760: 2 };
const SKELETON_RATIOS = [
  "4 / 5",
  "1 / 1",
  "3 / 4",
  "4 / 3",
  "3 / 4",
  "4 / 5",
  "1 / 1",
  "4 / 3",
  "4 / 5",
  "1 / 1",
];

const BUTTON =
  "border-k-border bg-k-surface-1 text-k-fg-muted hover:text-k-fg hover:border-k-accent-border flex h-[28px] flex-none items-center justify-center gap-2 rounded-[8px] border px-[12px] text-[12.5px] disabled:cursor-default disabled:opacity-50";

function FramesGrid({ children }: { children: React.ReactNode }) {
  return (
    <Masonry
      breakpointCols={COLUMNS}
      className="-ml-3 flex"
      columnClassName="min-w-0 pl-3"
    >
      {children}
    </Masonry>
  );
}

export function FramesView() {
  const api = useTRPC();
  const { t } = useTranslation();
  const { inference } = useClientConfig();

  const stats = useQuery(
    api.frames.stats.queryOptions(undefined, {
      refetchOnMount: "always",
      refetchInterval: (query) => framesPollInterval(query.state.data?.pending),
    }),
  );
  const pending = stats.data?.pending ?? 0;
  const unscanned = stats.data?.unscanned ?? 0;

  const list = useInfiniteQuery(
    api.frames.list.infiniteQueryOptions(
      {},
      {
        initialCursor: null,
        getNextPageParam: (lastPage) => lastPage.nextCursor,
        refetchOnMount: "always",
        refetchInterval: framesPollInterval(pending),
      },
    ),
  );
  const {
    data,
    hasNextPage,
    fetchNextPage,
    isFetching,
    isFetchNextPageError,
    refetch,
  } = list;

  // The last File can finish between two polls of the grid
  const wasPending = useRef(false);
  useEffect(() => {
    if (wasPending.current && pending === 0) {
      void refetch();
    }
    wasPending.current = pending > 0;
  }, [pending, refetch]);

  const frames = data?.pages.flatMap((page) => page.frames) ?? [];

  const [failedImages, setFailedImages] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const markFailed = useCallback((key: string) => {
    setFailedImages((previous) => new Set(previous).add(key));
  }, []);
  const aspectRatios = useRef(new Map<string, number>());
  const visibleCount = countVisibleFrames(frames, failedImages);

  // Runs again after every fetch, so a page that does not fill the viewport
  // (or whose images all fail) leads to the next one. A failed fetch waits for
  // the person to retry, instead of looping.
  const { ref: loadMoreRef, inView } = useInView();
  useEffect(() => {
    if (inView && hasNextPage && !isFetching && !isFetchNextPageError) {
      void fetchNextPage({ cancelRefetch: false });
    }
  }, [inView, hasNextPage, isFetching, isFetchNextPageError, fetchNextPage]);

  const queryClient = useQueryClient();
  const scan = useMutation(
    api.frames.scanLibrary.mutationOptions({
      onSuccess: () => invalidateFramesQueries(queryClient, api),
    }),
  );
  const scanLock = useRef(false);
  const startScan = () => {
    if (scanLock.current) {
      return;
    }
    scanLock.current = true;
    scan.mutate(undefined, {
      onSettled: () => {
        scanLock.current = false;
      },
    });
  };
  const wasRefused = scan.error?.data?.code === "PRECONDITION_FAILED";
  const canScan = isScanAvailable(inference, wasRefused);

  const isEmpty = !!data && visibleCount === 0 && !hasNextPage;

  const scanButton = (
    <button
      type="button"
      className={BUTTON}
      onClick={startScan}
      disabled={scan.isPending}
    >
      <ScanSearch size={15} strokeWidth={1.75} aria-hidden />
      {t("frames.scan_library")}
    </button>
  );

  const scanMessage = !canScan ? (
    <p className="text-k-fg-muted text-[12.5px]">
      {t("frames.scan_unavailable")}
    </p>
  ) : scan.isError ? (
    <p role="alert" className="text-k-fg-muted text-[12.5px]">
      {t("frames.scan_failed")}
    </p>
  ) : scan.data?.enqueued === 0 && pending === 0 ? (
    <p role="status" className="text-k-fg-muted text-[12.5px]">
      {t("frames.nothing_to_scan")}
    </p>
  ) : null;

  return (
    <div className="-m-4 flex flex-col">
      <div className="flex w-full max-w-[1400px] flex-col">
        <div className="flex items-center gap-[14px] px-[22px] pb-[12px] pt-[15px]">
          <div className="flex min-w-0 flex-col gap-[3px]">
            <h1 className="text-k-section-label text-[15px] font-semibold uppercase tracking-[0.06em]">
              {t("frames.title")}
            </h1>
            <p className="font-k-mono text-k-fg-dim flex flex-wrap items-center gap-x-[6px] text-[11.5px]">
              {stats.data && (
                <span>{t("frames.count", { count: stats.data.frames })}</span>
              )}
              <span role="status" className="flex items-center gap-[5px]">
                {pending > 0 && (
                  <>
                    <Loader2
                      size={11}
                      aria-hidden
                      className="animate-spin motion-reduce:animate-none"
                    />
                    {t("frames.scanning", { count: pending })}
                  </>
                )}
              </span>
            </p>
          </div>
          {!isEmpty && canScan && unscanned > 0 && (
            <div className="ml-auto">{scanButton}</div>
          )}
        </div>

        <div className="flex flex-col gap-3 px-[22px] pb-[22px]">
          {!isEmpty && unscanned > 0 && scanMessage}

          {!data ? (
            list.isError ? (
              <div
                role="alert"
                className="flex flex-col items-center gap-3 py-16 text-center"
              >
                <p className="text-k-fg-muted text-[13px]">
                  {t("frames.load_error")}
                </p>
                <button
                  type="button"
                  className={BUTTON}
                  onClick={() => void refetch()}
                >
                  {t("frames.retry")}
                </button>
              </div>
            ) : (
              <div aria-busy="true" aria-label={t("frames.loading")}>
                <FramesGrid>
                  {SKELETON_RATIOS.map((ratio, i) => (
                    <div
                      key={i}
                      className="border-k-border bg-k-surface-1 mb-3 animate-pulse rounded-[12px] border motion-reduce:animate-none"
                      style={{ aspectRatio: ratio }}
                    />
                  ))}
                </FramesGrid>
              </div>
            )
          ) : isEmpty ? (
            <div className="mx-auto flex max-w-[420px] flex-col items-center gap-3 py-16 text-center">
              <h2 className="text-k-fg text-[14px] font-medium">
                {t("frames.empty_title")}
              </h2>
              <p className="text-k-fg-muted text-[12.5px] leading-relaxed">
                {t("frames.empty_description")}
              </p>
              {canScan && (unscanned > 0 || pending === 0) && scanButton}
              {scanMessage}
            </div>
          ) : (
            <>
              <FramesGrid>
                {frames.map((frame) => {
                  const key = frameImageKey(frame);
                  const src = frameImageSrc(frame);
                  // A failed tile keeps its place in the list handed to
                  // Masonry, which deals items to columns by position: dropping
                  // it would move every later tile to another column.
                  return (
                    <FrameSlot
                      key={frame.bookmarkId}
                      hidden={!src || failedImages.has(key)}
                    >
                      {src && (
                        <FrameTile
                          bookmarkId={frame.bookmarkId}
                          name={frameName(frame.title, t("frames.untitled"))}
                          src={src}
                          knownAspectRatio={aspectRatios.current.get(key)}
                          onAspectRatio={(ratio) =>
                            aspectRatios.current.set(key, ratio)
                          }
                          onImageError={() => markFailed(key)}
                        />
                      )}
                    </FrameSlot>
                  );
                })}
              </FramesGrid>

              {isFetchNextPageError ? (
                <div role="alert" className="flex flex-col items-center gap-2">
                  <p className="text-k-fg-muted text-[12.5px]">
                    {t("frames.load_error")}
                  </p>
                  <button
                    type="button"
                    className={BUTTON}
                    onClick={() => void fetchNextPage()}
                  >
                    {t("frames.retry")}
                  </button>
                </div>
              ) : (
                hasNextPage && (
                  <div ref={loadMoreRef} className="flex justify-center py-3">
                    <Loader2
                      size={16}
                      aria-label={t("frames.loading")}
                      className="text-k-fg-dim animate-spin motion-reduce:animate-none"
                    />
                  </div>
                )
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function FrameSlot({
  hidden,
  children,
}: {
  hidden: boolean;
  children: React.ReactNode;
}) {
  return hidden ? null : <>{children}</>;
}

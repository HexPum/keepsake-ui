"use client";

import React, { useState } from "react";
import Link from "next/link";
import { cn } from "@/lib/utils";

// Reserved until the image says what its own shape is. Without a height, every
// tile would count as on screen: all images would load at once and the end of
// the grid would never leave the viewport.
const PLACEHOLDER_ASPECT_RATIO = 4 / 5;

export function FrameTile({
  bookmarkId,
  name,
  src,
  knownAspectRatio,
  onAspectRatio,
  onImageError,
}: {
  bookmarkId: string;
  name: string;
  src: string;
  /** From an earlier load, so that a remounted tile keeps its height. */
  knownAspectRatio?: number;
  onAspectRatio: (ratio: number) => void;
  onImageError: () => void;
}) {
  const [loadedSrc, setLoadedSrc] = useState<string | null>(null);
  const loaded = loadedSrc === src;

  return (
    <div className="mb-3">
      <Link
        href={`/dashboard/preview/${bookmarkId}`}
        scroll={false}
        prefetch={false}
        aria-label={name}
        className="border-k-border bg-k-surface-1 hover:border-k-accent-border relative block overflow-hidden rounded-[12px] border"
        style={
          loaded
            ? undefined
            : { aspectRatio: knownAspectRatio ?? PLACEHOLDER_ASPECT_RATIO }
        }
      >
        {/* A plain img: next/image needs the dimensions up front, and these
            are shown at their natural aspect ratio. */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          className={cn(
            "block w-full",
            loaded ? "h-auto" : "absolute inset-0 h-full opacity-0",
          )}
          onLoad={(e) => {
            const { naturalWidth, naturalHeight } = e.currentTarget;
            if (naturalWidth > 0 && naturalHeight > 0) {
              onAspectRatio(naturalWidth / naturalHeight);
            }
            setLoadedSrc(src);
          }}
          onError={onImageError}
        />
      </Link>
    </div>
  );
}

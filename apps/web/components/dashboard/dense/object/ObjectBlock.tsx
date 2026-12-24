"use client";

import { FormEvent, useEffect, useId, useRef, useState } from "react";
import Image from "next/image";
import { Switch } from "@/components/ui/switch";
import {
  applyObjectToggle,
  eligibleImageAssets,
  isWebUrl,
  normaliseShopUrl,
  objectSourceSignature,
} from "@/lib/dense/object";
import useUpload from "@/lib/hooks/upload-file";
import { useInvalidateObjects } from "@/lib/hooks/useInvalidateObjects";
import { useTranslation } from "@/lib/i18n/client";
import { cn } from "@/lib/utils";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pencil, RotateCcw, Upload } from "lucide-react";
import { toast } from "sonner";

import { useAttachBookmarkAsset } from "@karakeep/shared-react/hooks/assets";
import { useTRPC } from "@karakeep/shared-react/trpc";
import type { ZBookmark } from "@karakeep/shared/types/bookmarks";
import { getAssetUrl } from "@karakeep/shared/utils/assetUtils";

const PENDING_POLL_MS = 3000;
const IMAGE_ACCEPT = "image/jpeg,image/png,image/webp,image/gif";

const LABEL =
  "font-k-mono text-k-fg-dim text-[10px] font-medium uppercase tracking-[0.08em]";
const BUTTON =
  "border-k-border text-k-fg-muted hover:text-k-fg hover:bg-k-surface-2 inline-flex flex-none items-center gap-[6px] rounded-[7px] border px-[9px] py-[4px] text-[11.5px] aria-disabled:opacity-50";

function isRefusal(error: unknown) {
  return (
    (error as { data?: { code?: string } } | null)?.data?.code === "BAD_REQUEST"
  );
}

/**
 * The "Object" block of the detail read-out, shared by desktop and mobile.
 * Only for Files the viewer owns: `frames.get` refuses everyone else.
 */
export function ObjectBlock({ bookmark }: { bookmark: ZBookmark }) {
  const { t } = useTranslation();
  const api = useTRPC();
  const queryClient = useQueryClient();
  const invalidateObjects = useInvalidateObjects();
  const switchId = useId();
  const headingId = useId();
  const bookmarkId = bookmark.id;

  const {
    data: object,
    isError,
    refetch,
  } = useQuery(
    api.frames.get.queryOptions(
      { bookmarkId },
      {
        refetchOnMount: "always",
        refetchInterval: (query) =>
          query.state.data?.status === "pending" ? PENDING_POLL_MS : false,
      },
    ),
  );

  // Attachments and crawls are changed elsewhere, but decide what this shows.
  const signature = objectSourceSignature(bookmark);
  const previousSignature = useRef(signature);
  useEffect(() => {
    if (previousSignature.current !== signature) {
      previousSignature.current = signature;
      invalidateObjects();
    }
  }, [signature, invalidateObjects]);

  // A job that just finished can have changed Frames and the notices.
  const status = object?.status;
  const previousStatus = useRef(status);
  useEffect(() => {
    if (previousStatus.current === "pending" && status !== "pending") {
      void queryClient.invalidateQueries(api.frames.list.pathFilter());
      void queryClient.invalidateQueries(api.frames.stats.pathFilter());
      void queryClient.invalidateQueries(api.notices.pathFilter());
    }
    previousStatus.current = status;
  }, [status, api, queryClient]);

  const { mutate: toggle, isPending: isToggling } = useMutation(
    api.frames.update.mutationOptions({
      onMutate: async (input) => {
        const key = api.frames.get.queryKey({ bookmarkId: input.bookmarkId });
        await queryClient.cancelQueries({ queryKey: key });
        const previous = queryClient.getQueryData(key);
        if (previous && input.isPhysicalObject !== undefined) {
          queryClient.setQueryData(
            key,
            applyObjectToggle(previous, input.isPhysicalObject),
          );
        }
        return { previous };
      },
      onError: (_error, input, context) => {
        if (context?.previous) {
          queryClient.setQueryData(
            api.frames.get.queryKey({ bookmarkId: input.bookmarkId }),
            context.previous,
          );
        }
        toast.error(t("object.toggle_failed"));
      },
      onSuccess: (result) => {
        queryClient.setQueryData(
          api.frames.get.queryKey({ bookmarkId: result.bookmarkId }),
          result,
        );
      },
      onSettled: invalidateObjects,
    }),
  );

  const isOn = !!object?.isPhysicalObject;

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-[10px]">
      <div className="flex min-h-[20px] items-center gap-[10px]">
        <h2 id={headingId} className={LABEL}>
          {t("object.title")}
        </h2>
        <span
          role="status"
          className="font-k-mono text-k-fg-dim min-w-0 truncate text-[10.5px]"
        >
          {status === "pending" ? t("object.analysing") : ""}
        </span>
        <label
          htmlFor={switchId}
          className="text-k-fg-muted ml-auto flex-none text-[12px]"
        >
          {t("object.physical_object")}
        </label>
        <Switch
          id={switchId}
          checked={isOn}
          disabled={!object}
          // Not `disabled` while saving: that would drop keyboard focus
          aria-disabled={isToggling || undefined}
          onCheckedChange={(checked) => {
            if (!isToggling) {
              toggle({ bookmarkId, isPhysicalObject: checked });
            }
          }}
          className="data-[state=checked]:bg-k-accent data-[state=unchecked]:bg-k-border h-[18px] w-[32px] [&>span[data-state=checked]]:translate-x-[14px] [&>span]:size-[14px] [&>span]:shadow-none"
        />
      </div>

      {isError && !object && (
        <div className="text-k-fg-muted flex items-center gap-[10px] text-[12px]">
          <span>{t("object.load_failed")}</span>
          <button type="button" onClick={() => refetch()} className={BUTTON}>
            {t("object.retry")}
          </button>
        </div>
      )}

      {object && isOn && (
        <div className="border-k-border bg-k-surface-1 flex flex-col gap-[14px] rounded-[10px] border p-[12px]">
          <ImageField
            bookmark={bookmark}
            imageAssetId={object.imageAssetId}
            imageUrl={object.imageUrl}
            hasChosenImage={object.hasChosenImage}
          />
          <ShopUrlField
            bookmarkId={bookmarkId}
            shopUrl={object.shopUrl}
            isOverridden={object.isShopUrlOverridden}
          />
        </div>
      )}
    </section>
  );
}

/** `frames.update` for the fields that wait for the server's answer. */
function useObjectUpdate() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  const invalidateObjects = useInvalidateObjects();
  return useMutation(
    api.frames.update.mutationOptions({
      onSuccess: (result) => {
        queryClient.setQueryData(
          api.frames.get.queryKey({ bookmarkId: result.bookmarkId }),
          result,
        );
        invalidateObjects();
      },
    }),
  );
}

function ImageField({
  bookmark,
  imageAssetId,
  imageUrl,
  hasChosenImage,
}: {
  bookmark: ZBookmark;
  imageAssetId: string | null;
  imageUrl: string | null;
  hasChosenImage: boolean;
}) {
  const { t } = useTranslation();
  const bookmarkId = bookmark.id;
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false);
  const [brokenSrcs, setBrokenSrcs] = useState<string[]>([]);
  const markBroken = (src: string) =>
    setBrokenSrcs((previous) => [...previous, src]);

  const { mutateAsync: update, isPending: isUpdating } = useObjectUpdate();
  const { mutateAsync: upload } = useUpload({});
  const { mutateAsync: attach } = useAttachBookmarkAsset();
  const isBusy = busy || isUpdating;

  const src = imageAssetId ? getAssetUrl(imageAssetId) : imageUrl;
  const candidates = eligibleImageAssets(bookmark).filter(
    (asset) => !brokenSrcs.includes(getAssetUrl(asset.id)),
  );

  const choose = async (assetId: string | null) => {
    if (isBusy) return;
    try {
      await update({ bookmarkId, representativeImageAssetId: assetId });
    } catch (e) {
      toast.error(
        t(isRefusal(e) ? "object.image_refused" : "object.save_failed"),
      );
    }
  };

  const uploadImage = async (file: File) => {
    setBusy(true);
    // Which step a failure happened in decides what the person is told
    let failure:
      | "object.upload_failed"
      | "object.attach_failed"
      | "object.set_failed" = "object.upload_failed";
    try {
      const uploaded = await upload(file);
      if (!uploaded.contentType.startsWith("image/")) {
        toast.error(t("object.not_an_image"));
        return;
      }
      failure = "object.attach_failed";
      await attach({
        bookmarkId,
        asset: { id: uploaded.assetId, assetType: "userUploaded" },
      });
      failure = "object.set_failed";
      await update({
        bookmarkId,
        representativeImageAssetId: uploaded.assetId,
      });
    } catch {
      toast.error(t(failure));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-[8px]">
      <p className={LABEL}>{t("object.image")}</p>

      <div className="flex items-center gap-[10px]">
        {src && !brokenSrcs.includes(src) ? (
          <Image
            key={src}
            unoptimized
            src={src}
            alt={t("object.image_alt")}
            width={72}
            height={72}
            onError={() => markBroken(src)}
            className="border-k-border size-[72px] flex-none rounded-[8px] border object-cover"
          />
        ) : null}
        <p className="text-k-fg-dim text-[11.5px] leading-[1.5]">
          {!src
            ? t("object.no_image")
            : brokenSrcs.includes(src)
              ? t("object.image_unavailable")
              : t(
                  hasChosenImage
                    ? "object.image_chosen"
                    : "object.image_automatic",
                )}
        </p>
      </div>

      {candidates.length > 0 && (
        <div
          role="group"
          aria-label={t("object.choose_image")}
          className="flex flex-wrap gap-[6px]"
        >
          {candidates.map((asset, index) => {
            const assetSrc = getAssetUrl(asset.id);
            const name =
              asset.fileName ||
              t("object.attached_image", { number: index + 1 });
            const selected = asset.id === imageAssetId;
            return (
              <button
                key={asset.id}
                type="button"
                aria-label={t("object.use_image", { name })}
                aria-pressed={selected}
                aria-disabled={isBusy || undefined}
                title={name}
                onClick={() => choose(asset.id)}
                className={cn(
                  "size-[44px] flex-none overflow-hidden rounded-[7px] border",
                  selected ? "border-k-accent" : "border-k-border",
                )}
              >
                <Image
                  unoptimized
                  src={assetSrc}
                  alt=""
                  width={44}
                  height={44}
                  onError={() => markBroken(assetSrc)}
                  className="size-full object-cover"
                />
              </button>
            );
          })}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-[6px]">
        <input
          ref={fileInput}
          type="file"
          accept={IMAGE_ACCEPT}
          aria-label={t("object.upload_image")}
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void uploadImage(file);
          }}
        />
        <button
          ref={uploadButton}
          type="button"
          aria-disabled={isBusy || undefined}
          onClick={() => {
            if (!isBusy) fileInput.current?.click();
          }}
          className={BUTTON}
        >
          <Upload size={12} aria-hidden />
          {busy ? t("object.uploading") : t("object.upload_image")}
        </button>
        {hasChosenImage && (
          <button
            type="button"
            aria-disabled={isBusy || undefined}
            onClick={() => {
              // This button goes away once the reset lands
              uploadButton.current?.focus();
              void choose(null);
            }}
            className={BUTTON}
          >
            <RotateCcw size={12} aria-hidden />
            {t("object.reset_image")}
          </button>
        )}
      </div>
    </div>
  );
}

function ShopUrlField({
  bookmarkId,
  shopUrl,
  isOverridden,
}: {
  bookmarkId: string;
  shopUrl: string | null;
  isOverridden: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  const inputId = useId();
  const errorId = useId();
  const { mutate: update, isPending } = useObjectUpdate();
  const isEditing = draft !== null;

  useEffect(() => {
    if (!isEditing && restoreFocus.current) {
      restoreFocus.current = false;
      editButton.current?.focus();
    }
  }, [isEditing]);

  const close = () => {
    restoreFocus.current = true;
    setDraft(null);
    setError(null);
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft === null || isPending) return;
    const url = normaliseShopUrl(draft);
    if (!url) {
      setError(t("object.shop_url_invalid"));
      return;
    }
    // Saving the automatic value unchanged must not pin it
    if (url === shopUrl) {
      close();
      return;
    }
    update(
      { bookmarkId, shopUrl: url },
      {
        onSuccess: close,
        onError: (err) =>
          setError(
            t(
              isRefusal(err) ? "object.shop_url_refused" : "object.save_failed",
            ),
          ),
      },
    );
  };

  return (
    <div className="flex flex-col gap-[8px]">
      <label htmlFor={isEditing ? inputId : undefined} className={LABEL}>
        {t("object.shop_url")}
      </label>
      {isEditing ? (
        <form
          noValidate
          onSubmit={submit}
          // Escape cancels the edit: the preview modal leaves it alone for
          // anything inside this attribute, and no shortcut sees the keys.
          data-escape-local
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") {
              e.preventDefault();
              close();
            }
          }}
          className="flex flex-col gap-[6px]"
        >
          <div className="flex flex-wrap items-center gap-[6px]">
            <input
              id={inputId}
              // Opened by the person pressing Edit
              autoFocus
              type="text"
              inputMode="url"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={draft}
              aria-invalid={!!error}
              aria-describedby={error ? errorId : undefined}
              onChange={(e) => {
                setDraft(e.target.value);
                setError(null);
              }}
              className="border-k-border bg-k-surface-2 text-k-fg focus:border-k-accent min-w-0 flex-1 rounded-[7px] border px-[9px] py-[4px] text-[12px]"
            />
            <button
              type="submit"
              aria-disabled={isPending || undefined}
              className={BUTTON}
            >
              {t("object.save")}
            </button>
            <button type="button" onClick={close} className={BUTTON}>
              {t("object.cancel")}
            </button>
          </div>
          {error && (
            <p
              id={errorId}
              role="alert"
              className="text-[11.5px] text-destructive"
            >
              {error}
            </p>
          )}
        </form>
      ) : (
        <div className="flex items-center gap-[6px]">
          {shopUrl && isWebUrl(shopUrl) ? (
            <a
              href={shopUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="text-k-fg-muted hover:text-k-fg min-w-0 flex-1 truncate text-[12px] hover:underline"
            >
              {shopUrl}
            </a>
          ) : (
            <span className="text-k-fg-dim min-w-0 flex-1 text-[12px]">
              {t("object.no_shop_url")}
            </span>
          )}
          <button
            ref={editButton}
            type="button"
            aria-label={t("object.edit_shop_url")}
            title={t("object.edit_shop_url")}
            onClick={() => setDraft(shopUrl ?? "")}
            className={BUTTON}
          >
            <Pencil size={12} aria-hidden />
          </button>
          {isOverridden && (
            <button
              type="button"
              aria-label={t("object.reset_shop_url")}
              title={t("object.reset_shop_url")}
              aria-disabled={isPending || undefined}
              onClick={() => {
                if (isPending) return;
                editButton.current?.focus();
                update(
                  { bookmarkId, shopUrl: null },
                  { onError: () => toast.error(t("object.save_failed")) },
                );
              }}
              className={BUTTON}
            >
              <RotateCcw size={12} aria-hidden />
            </button>
          )}
        </div>
      )}
    </div>
  );
}

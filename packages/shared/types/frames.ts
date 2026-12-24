import { z } from "zod";

import { zCursorV2 } from "./pagination";

export const DEFAULT_NUM_FRAMES_PER_PAGE = 40;
export const MAX_NUM_FRAMES_PER_PAGE = 100;
export const DEFAULT_NUM_NOTICES_PER_PAGE = 30;
export const MAX_NUM_NOTICES_PER_PAGE = 100;

export const zObjectProfileSchema = z.object({
  category: z.string().nullable(),
  brand: z.string().nullable(),
  colours: z.array(z.string()),
  materials: z.array(z.string()),
  form: z.string().nullable(),
  features: z.array(z.string()),
});
export type ZObjectProfile = z.infer<typeof zObjectProfileSchema>;

export function objectProfileToSearchText(
  profile: ZObjectProfile | null | undefined,
): string | null {
  if (!profile) {
    return null;
  }
  const text = [
    profile.category,
    profile.brand,
    ...profile.colours,
    ...profile.materials,
    profile.form,
    ...profile.features,
  ]
    .map((value) => value?.trim())
    .filter((value) => !!value)
    .join(", ");
  return text || null;
}

export const zNoticeKindSchema = z.enum([
  "missing_image",
  "missing_shop_url",
  "failed_crawl",
]);
export type ZNoticeKind = z.infer<typeof zNoticeKindSchema>;

export const zFrameSchema = z.object({
  bookmarkId: z.string(),
  title: z.string().nullable(),
  createdAt: z.date(),
  // Exactly one of the two is set
  imageAssetId: z.string().nullable(),
  imageUrl: z.string().nullable(),
});
export type ZFrame = z.infer<typeof zFrameSchema>;

export const zGetFramesResponseSchema = z.object({
  frames: z.array(zFrameSchema),
  nextCursor: zCursorV2.nullable(),
});
export type ZGetFramesResponse = z.infer<typeof zGetFramesResponseSchema>;

export const zPhysicalObjectSchema = z.object({
  bookmarkId: z.string(),
  status: z.enum(["pending", "success", "failure", "skipped"]).nullable(),
  isPhysicalObject: z.boolean(),
  isOverridden: z.boolean(),
  imageAssetId: z.string().nullable(),
  imageUrl: z.string().nullable(),
  hasChosenImage: z.boolean(),
  shopUrl: z.string().nullable(),
  isShopUrlOverridden: z.boolean(),
});
export type ZPhysicalObject = z.infer<typeof zPhysicalObjectSchema>;

export const zNoticeSchema = z.object({
  kind: zNoticeKindSchema,
  bookmarkId: z.string(),
  title: z.string().nullable(),
  url: z.string().nullable(),
  createdAt: z.date(),
});
export type ZNotice = z.infer<typeof zNoticeSchema>;

// One File can have several notices, so the kind is part of the cursor.
export const zNoticeCursorSchema = zCursorV2.extend({
  kind: zNoticeKindSchema,
});
export type ZNoticeCursor = z.infer<typeof zNoticeCursorSchema>;

export const zGetNoticesResponseSchema = z.object({
  notices: z.array(zNoticeSchema),
  nextCursor: zNoticeCursorSchema.nullable(),
});
export type ZGetNoticesResponse = z.infer<typeof zGetNoticesResponseSchema>;

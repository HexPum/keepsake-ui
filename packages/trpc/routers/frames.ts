import { z } from "zod";

import { zBookmarkUrlSchema } from "@karakeep/shared/types/bookmarks";
import {
  DEFAULT_NUM_FRAMES_PER_PAGE,
  MAX_NUM_FRAMES_PER_PAGE,
  zGetFramesResponseSchema,
  zPhysicalObjectSchema,
} from "@karakeep/shared/types/frames";
import { zCursorV2 } from "@karakeep/shared/types/pagination";

import { createScopedAuthedProcedure, router } from "../index";
import { actorFromContext } from "../lib/actor";
import { FramesService } from "../models/frames.service";
import { ensureBookmarkOwnership } from "./bookmarks";

const framesProcedure = createScopedAuthedProcedure("bookmarks").use((opts) => {
  return opts.next({
    ctx: {
      ...opts.ctx,
      actor: actorFromContext(opts.ctx),
      framesService: new FramesService(opts.ctx.db),
    },
  });
});

export const framesAppRouter = router({
  list: framesProcedure
    .input(
      z.object({
        cursor: zCursorV2.nullish(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_NUM_FRAMES_PER_PAGE)
          .optional()
          .default(DEFAULT_NUM_FRAMES_PER_PAGE),
        sortOrder: z.enum(["asc", "desc"]).optional().default("desc"),
      }),
    )
    .output(zGetFramesResponseSchema)
    .query(async ({ input, ctx }) => {
      return await ctx.framesService.list(ctx.actor, input);
    }),
  get: framesProcedure
    .input(z.object({ bookmarkId: z.string() }))
    .output(zPhysicalObjectSchema)
    .use(ensureBookmarkOwnership)
    .query(async ({ input, ctx }) => {
      return await ctx.framesService.get(input.bookmarkId);
    }),
  update: framesProcedure
    .input(
      z.object({
        bookmarkId: z.string(),
        isPhysicalObject: z.boolean().optional(),
        shopUrl: zBookmarkUrlSchema.nullish(),
        representativeImageAssetId: z.string().min(1).nullish(),
      }),
    )
    .output(zPhysicalObjectSchema)
    .use(ensureBookmarkOwnership)
    .mutation(async ({ input, ctx }) => {
      return await ctx.framesService.update(ctx.actor, input);
    }),
  stats: framesProcedure
    .output(
      z.object({
        // Files visible in Frames
        frames: z.number(),
        // Files that can be classified automatically
        total: z.number(),
        unscanned: z.number(),
        pending: z.number(),
      }),
    )
    .query(async ({ ctx }) => {
      return await ctx.framesService.stats(ctx.actor);
    }),
  scanLibrary: framesProcedure
    .output(z.object({ enqueued: z.number() }))
    .mutation(async ({ ctx }) => {
      return await ctx.framesService.scanLibrary(ctx.actor);
    }),
});

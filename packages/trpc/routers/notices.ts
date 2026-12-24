import { z } from "zod";

import {
  DEFAULT_NUM_NOTICES_PER_PAGE,
  MAX_NUM_NOTICES_PER_PAGE,
  zGetNoticesResponseSchema,
  zNoticeCursorSchema,
  zNoticeKindSchema,
} from "@karakeep/shared/types/frames";

import { createScopedAuthedProcedure, router } from "../index";
import { actorFromContext } from "../lib/actor";
import { NoticesService } from "../models/notices.service";
import { ensureBookmarkOwnership } from "./bookmarks";

const noticesProcedure = createScopedAuthedProcedure("bookmarks").use(
  (opts) => {
    return opts.next({
      ctx: {
        ...opts.ctx,
        actor: actorFromContext(opts.ctx),
        noticesService: new NoticesService(opts.ctx.db),
      },
    });
  },
);

export const noticesAppRouter = router({
  list: noticesProcedure
    .input(
      z.object({
        cursor: zNoticeCursorSchema.nullish(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(MAX_NUM_NOTICES_PER_PAGE)
          .optional()
          .default(DEFAULT_NUM_NOTICES_PER_PAGE),
      }),
    )
    .output(zGetNoticesResponseSchema)
    .query(async ({ input, ctx }) => {
      return await ctx.noticesService.list(
        ctx.actor,
        input.cursor,
        input.limit,
      );
    }),
  count: noticesProcedure
    .output(z.object({ count: z.number() }))
    .query(async ({ ctx }) => {
      return { count: await ctx.noticesService.count(ctx.actor) };
    }),
  dismiss: noticesProcedure
    .input(z.object({ bookmarkId: z.string(), kind: zNoticeKindSchema }))
    .use(ensureBookmarkOwnership)
    .mutation(async ({ input, ctx }) => {
      await ctx.noticesService.dismiss(ctx.actor, {
        bookmarkId: input.bookmarkId,
        kind: input.kind,
      });
    }),
  dismissAll: noticesProcedure.mutation(async ({ ctx }) => {
    await ctx.noticesService.dismissAll(ctx.actor);
  }),
});

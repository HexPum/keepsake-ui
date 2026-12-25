import { and, asc, count, desc, eq, gte, lt, or, sql, SQL } from "drizzle-orm";
import { unionAll } from "drizzle-orm/sqlite-core";

import type { DB } from "@karakeep/db";
import {
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  bookmarkTexts,
  dismissedNotices,
  physicalObjects,
} from "@karakeep/db/schema";
import type {
  ZNotice,
  ZNoticeCursor,
  ZNoticeKind,
} from "@karakeep/shared/types/frames";

import {
  effectiveShopUrlSql,
  effectiveVerdictSql,
  fileTitleSql,
  representativeImageSql,
} from "./frames.repo";

export class NoticesRepo {
  constructor(private db: DB) {}

  /** Every open notice of the user, one row per File and kind. */
  private openNotices(userId: string) {
    const select = (kind: ZNoticeKind, condition: SQL) =>
      this.db
        .select({
          kind: sql<ZNoticeKind>`${sql.raw(`'${kind}'`)}`.as("kind"),
          bookmarkId: bookmarks.id,
          title: fileTitleSql.as("title"),
          url: sql<string | null>`coalesce(
            (select ${bookmarkLinks.url} from ${bookmarkLinks} where ${bookmarkLinks.id} = ${bookmarks.id}),
            (select ${bookmarkAssets.sourceUrl} from ${bookmarkAssets} where ${bookmarkAssets.id} = ${bookmarks.id}),
            (select ${bookmarkTexts.sourceUrl} from ${bookmarkTexts} where ${bookmarkTexts.id} = ${bookmarks.id})
          )`.as("url"),
          createdAt: bookmarks.createdAt,
        })
        .from(bookmarks)
        .leftJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
        .where(
          and(
            eq(bookmarks.userId, userId),
            eq(bookmarks.archived, false),
            condition,
            sql`not exists (
              select 1 from ${dismissedNotices}
              where ${dismissedNotices.bookmarkId} = ${bookmarks.id}
                and ${dismissedNotices.kind} = ${kind}
            )`,
          ),
        );

    const image = representativeImageSql();
    return unionAll(
      select(
        "missing_image",
        sql`${effectiveVerdictSql} = 1 and coalesce(${image.assetId}, ${image.externalUrl}) is null`,
      ),
      select(
        "missing_shop_url",
        sql`${effectiveVerdictSql} = 1 and ${effectiveShopUrlSql} is null`,
      ),
      select(
        "failed_crawl",
        // Same definition as bookmarks.getBrokenLinks, except that a crawl in
        // progress is not reported.
        sql`exists (
          select 1 from ${bookmarkLinks}
          where ${bookmarkLinks.id} = ${bookmarks.id}
            and (
              ${bookmarkLinks.crawlStatus} = 'failure'
              or (
                ${bookmarkLinks.crawlStatus} = 'success'
                and ${bookmarkLinks.crawlStatusCode} not between 200 and 299
              )
            )
        )`,
      ),
    ).as("openNotices");
  }

  async list(
    userId: string,
    cursor: ZNoticeCursor | null | undefined,
    limit: number,
  ): Promise<{ notices: ZNotice[]; nextCursor: ZNoticeCursor | null }> {
    const notices = this.openNotices(userId);
    const results: ZNotice[] = await this.db
      .select()
      .from(notices)
      .where(
        cursor
          ? or(
              lt(notices.createdAt, cursor.createdAt),
              and(
                eq(notices.createdAt, cursor.createdAt),
                or(
                  lt(notices.bookmarkId, cursor.id),
                  and(
                    eq(notices.bookmarkId, cursor.id),
                    gte(notices.kind, cursor.kind),
                  ),
                ),
              ),
            )
          : undefined,
      )
      .orderBy(
        desc(notices.createdAt),
        desc(notices.bookmarkId),
        asc(notices.kind),
      )
      .limit(limit + 1);

    let nextCursor: ZNoticeCursor | null = null;
    if (results.length > limit) {
      const nextItem = results.pop()!;
      nextCursor = {
        id: nextItem.bookmarkId,
        createdAt: nextItem.createdAt,
        kind: nextItem.kind,
      };
    }

    return { notices: results, nextCursor };
  }

  async count(userId: string): Promise<number> {
    const [result] = await this.db
      .select({ count: count() })
      .from(this.openNotices(userId));
    return result.count;
  }

  async dismiss(
    userId: string,
    notice: { bookmarkId: string; kind: ZNoticeKind },
  ): Promise<void> {
    await this.db
      .insert(dismissedNotices)
      .values({ userId, ...notice })
      .onConflictDoNothing();
  }

  /** One statement, so that no notice has to be read out first. */
  async dismissAll(userId: string): Promise<void> {
    const notices = this.openNotices(userId);
    await this.db
      .insert(dismissedNotices)
      .select(
        this.db
          .select({
            userId: sql<string>`${userId}`.as("userId"),
            bookmarkId: notices.bookmarkId,
            kind: notices.kind,
            createdAt: sql<Date>`unixepoch()`.as("createdAt"),
          })
          .from(notices)
          // SQLite needs a WHERE to parse ON CONFLICT after a SELECT
          .where(sql`true`),
      )
      .onConflictDoNothing();
  }

  async clearDismissal(bookmarkId: string, kind: ZNoticeKind): Promise<void> {
    await this.db
      .delete(dismissedNotices)
      .where(
        and(
          eq(dismissedNotices.bookmarkId, bookmarkId),
          eq(dismissedNotices.kind, kind),
        ),
      );
  }
}

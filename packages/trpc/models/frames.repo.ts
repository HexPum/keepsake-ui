import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  lt,
  lte,
  or,
  sql,
} from "drizzle-orm";

import type { DB } from "@karakeep/db";
import {
  assets,
  AssetTypes,
  bookmarkAssets,
  bookmarkLinks,
  bookmarks,
  physicalObjects,
} from "@karakeep/db/schema";
import { BookmarkTypes } from "@karakeep/shared/types/bookmarks";
import { objectProfileToSearchText } from "@karakeep/shared/types/frames";
import type { ZFrame } from "@karakeep/shared/types/frames";
import type { ZCursor } from "@karakeep/shared/types/pagination";

// The SQL fragments below are correlated on `bookmarks` and `physicalObjects`:
// the query using them must select from `bookmarks` and (left) join
// `physicalObjects`.

export const effectiveVerdictSql = sql<number>`coalesce(${physicalObjects.override}, ${physicalObjects.detected}, 0)`;

export const effectiveShopUrlSql = sql<
  string | null
>`coalesce(${physicalObjects.shopUrl}, ${physicalObjects.detectedShopUrl})`;

export const fileTitleSql = sql<string | null>`coalesce(
  nullif(${bookmarks.title}, ''),
  (select nullif(${bookmarkLinks.title}, '') from ${bookmarkLinks} where ${bookmarkLinks.id} = ${bookmarks.id}),
  (select ${bookmarkAssets.fileName} from ${bookmarkAssets} where ${bookmarkAssets.id} = ${bookmarks.id})
)`;

/**
 * The only implementation of the Representative Image rule. At most one of
 * `assetId` and `externalUrl` is non-null. The scalar subqueries guarantee that
 * a File never yields more than one row.
 */
export function representativeImageSql(opts?: {
  ignoreImageShowsObject?: boolean;
}) {
  const automaticAllowed = opts?.ignoreImageShowsObject
    ? sql`1`
    : sql`coalesce(${physicalObjects.imageShowsObject}, 1) = 1`;

  // A chosen asset can since have been moved to another File.
  const chosen = sql<string | null>`(
    select ${assets.id} from ${assets}
    where ${assets.id} = ${physicalObjects.representativeImageAssetId}
      and ${assets.bookmarkId} = ${bookmarks.id}
      and ${assets.userId} = ${bookmarks.userId}
      and ${assets.contentType} like 'image/%'
      and ${assets.assetType} not in (${AssetTypes.LINK_SCREENSHOT}, ${AssetTypes.ASSET_SCREENSHOT})
  )`;
  const ownImage = sql<string | null>`(
    select ${assets.id} from ${bookmarkAssets}
    inner join ${assets} on ${assets.id} = ${bookmarkAssets.assetId}
    where ${bookmarkAssets.id} = ${bookmarks.id}
      and ${bookmarkAssets.assetType} = 'image'
      and ${assets.userId} = ${bookmarks.userId}
  )`;
  const banner = sql<string | null>`(
    select ${assets.id} from ${assets}
    where ${assets.bookmarkId} = ${bookmarks.id}
      and ${assets.userId} = ${bookmarks.userId}
      and ${assets.assetType} = ${AssetTypes.LINK_BANNER_IMAGE}
    order by ${assets.id}
    limit 1
  )`;
  const external = sql<string | null>`(
    select ${bookmarkLinks.imageUrl} from ${bookmarkLinks}
    where ${bookmarkLinks.id} = ${bookmarks.id}
      and (${bookmarkLinks.imageUrl} like 'http://%' or ${bookmarkLinks.imageUrl} like 'https://%')
  )`;

  const assetId = sql<
    string | null
  >`coalesce(${chosen}, case when ${automaticAllowed} then coalesce(${ownImage}, ${banner}) end)`;
  const externalUrl = sql<
    string | null
  >`case when ${assetId} is null and ${automaticAllowed} then ${external} end`;

  return { chosen, assetId, externalUrl };
}

export interface RepresentativeImage {
  /** Exactly one of `assetId` and `imageUrl` is set */
  assetId: string | null;
  imageUrl: string | null;
  /** Content type of the stored asset, null for an external image */
  contentType: string | null;
  isChosen: boolean;
}

/**
 * The effective Representative Image of a File, or null if it has none. Does not
 * check access. Pass `ignoreImageShowsObject` to get the image that the model
 * should look at, regardless of what it said about it last time.
 */
export async function resolveRepresentativeImage(
  db: DB,
  bookmarkId: string,
  opts?: { ignoreImageShowsObject?: boolean },
): Promise<RepresentativeImage | null> {
  const image = representativeImageSql(opts);
  const [row] = await db
    .select({
      chosen: image.chosen,
      assetId: image.assetId,
      imageUrl: image.externalUrl,
      contentType: sql<
        string | null
      >`(select ${assets.contentType} from ${assets} where ${assets.id} = ${image.assetId})`,
    })
    .from(bookmarks)
    .leftJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
    .where(eq(bookmarks.id, bookmarkId));

  if (!row || (row.assetId === null && row.imageUrl === null)) {
    return null;
  }
  return {
    assetId: row.assetId,
    imageUrl: row.imageUrl,
    contentType: row.contentType,
    isChosen: row.chosen !== null,
  };
}

/** The text that search indexes for a File's Object Profile, if any. */
export async function getObjectSearchText(
  db: DB,
  bookmarkId: string,
): Promise<string | null> {
  const row = await db.query.physicalObjects.findFirst({
    where: eq(physicalObjects.bookmarkId, bookmarkId),
    columns: { override: true, detected: true, profile: true },
  });
  if (!row || !(row.override ?? row.detected ?? false)) {
    return null;
  }
  return objectProfileToSearchText(row.profile);
}

type PhysicalObjectRow = typeof physicalObjects.$inferSelect;
export type PhysicalObjectUserValues = Partial<
  Pick<
    PhysicalObjectRow,
    "override" | "shopUrl" | "representativeImageAssetId" | "status"
  >
>;

// The Files that can be classified automatically
const isClassifiableSql = sql`(${bookmarks.type} = ${BookmarkTypes.LINK} or exists (
  select 1 from ${bookmarkAssets}
  where ${bookmarkAssets.id} = ${bookmarks.id} and ${bookmarkAssets.assetType} = 'image'
))`;

export class FramesRepo {
  constructor(private db: DB) {}

  async list(
    userId: string,
    opts: {
      cursor?: ZCursor | null;
      limit: number;
      sortOrder: "asc" | "desc";
    },
  ): Promise<{ frames: ZFrame[]; nextCursor: ZCursor | null }> {
    const image = representativeImageSql();
    const { cursor, limit } = opts;
    const [after, afterOrEqual, order] =
      opts.sortOrder === "asc" ? [gt, gte, asc] : [lt, lte, desc];

    const results = await this.db
      .select({
        bookmarkId: bookmarks.id,
        title: fileTitleSql,
        createdAt: bookmarks.createdAt,
        imageAssetId: image.assetId,
        imageUrl: image.externalUrl,
      })
      .from(bookmarks)
      .innerJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
      .where(
        and(
          this.visibleFrames(userId, image),
          cursor
            ? or(
                after(bookmarks.createdAt, cursor.createdAt),
                and(
                  eq(bookmarks.createdAt, cursor.createdAt),
                  afterOrEqual(bookmarks.id, cursor.id),
                ),
              )
            : undefined,
        ),
      )
      .orderBy(order(bookmarks.createdAt), order(bookmarks.id))
      .limit(limit + 1);

    let nextCursor: ZCursor | null = null;
    if (results.length > limit) {
      const nextItem = results.pop()!;
      nextCursor = {
        id: nextItem.bookmarkId,
        createdAt: nextItem.createdAt,
      };
    }

    return { frames: results, nextCursor };
  }

  /** The row (if any) together with the values derived from it. */
  async get(bookmarkId: string) {
    const image = representativeImageSql();
    const [result] = await this.db
      .select({
        type: bookmarks.type,
        assetType: sql<
          "image" | "pdf" | null
        >`(select ${bookmarkAssets.assetType} from ${bookmarkAssets} where ${bookmarkAssets.id} = ${bookmarks.id})`,
        status: physicalObjects.status,
        override: physicalObjects.override,
        detected: physicalObjects.detected,
        profile: physicalObjects.profile,
        userShopUrl: physicalObjects.shopUrl,
        shopUrl: effectiveShopUrlSql,
        chosenImageAssetId: image.chosen,
        imageAssetId: image.assetId,
        imageUrl: image.externalUrl,
      })
      .from(bookmarks)
      .leftJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
      .where(eq(bookmarks.id, bookmarkId));
    return result ?? null;
  }

  async getAsset(assetId: string) {
    const asset = await this.db.query.assets.findFirst({
      where: eq(assets.id, assetId),
    });
    return asset ?? null;
  }

  /**
   * Writes only the given values. A row created here has no job behind it, so
   * it is `skipped` rather than `pending` unless the caller says otherwise.
   */
  async upsert(
    bookmarkId: string,
    userId: string,
    values: PhysicalObjectUserValues,
  ): Promise<void> {
    await this.db
      .insert(physicalObjects)
      .values({ status: "skipped", ...values, bookmarkId, userId })
      .onConflictDoUpdate({
        target: physicalObjects.bookmarkId,
        set: { ...values, modifiedAt: new Date() },
      });
  }

  async setStatus(
    bookmarkId: string,
    status: PhysicalObjectRow["status"],
  ): Promise<void> {
    await this.db
      .update(physicalObjects)
      .set({ status })
      .where(eq(physicalObjects.bookmarkId, bookmarkId));
  }

  /**
   * Atomically marks a File that has no row, or a failed one, as pending.
   * Returns false if there was nothing to claim.
   */
  async claimForScan(bookmarkId: string, userId: string): Promise<boolean> {
    const claimed = await this.db
      .insert(physicalObjects)
      .values({ bookmarkId, userId, status: "pending" })
      .onConflictDoUpdate({
        target: physicalObjects.bookmarkId,
        set: { status: "pending", modifiedAt: new Date() },
        setWhere: eq(physicalObjects.status, "failure"),
      })
      .returning({ bookmarkId: physicalObjects.bookmarkId });
    return claimed.length > 0;
  }

  private visibleFrames(
    userId: string,
    image: ReturnType<typeof representativeImageSql>,
  ) {
    return and(
      eq(bookmarks.userId, userId),
      eq(bookmarks.archived, false),
      sql`${effectiveVerdictSql} = 1`,
      sql`coalesce(${image.assetId}, ${image.externalUrl}) is not null`,
    );
  }

  private classifiableFiles(userId: string) {
    return and(
      eq(bookmarks.userId, userId),
      eq(bookmarks.archived, false),
      isClassifiableSql,
    );
  }

  async getUnscanned(userId: string): Promise<string[]> {
    const results = await this.db
      .select({ id: bookmarks.id })
      .from(bookmarks)
      .leftJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
      .where(
        and(
          this.classifiableFiles(userId),
          sql`(${physicalObjects.status} is null or ${physicalObjects.status} = 'failure')`,
        ),
      )
      .orderBy(desc(bookmarks.createdAt), desc(bookmarks.id));
    return results.map((r) => r.id);
  }

  async countFrames(userId: string): Promise<number> {
    const image = representativeImageSql();
    const [result] = await this.db
      .select({ count: count() })
      .from(bookmarks)
      .innerJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
      .where(this.visibleFrames(userId, image));
    return result.count;
  }

  async stats(userId: string) {
    const [result] = await this.db
      .select({
        total: count(),
        unscanned: sql<number>`coalesce(sum(${physicalObjects.status} is null or ${physicalObjects.status} = 'failure'), 0)`,
        pending: sql<number>`coalesce(sum(${physicalObjects.status} = 'pending'), 0)`,
      })
      .from(bookmarks)
      .leftJoin(physicalObjects, eq(physicalObjects.bookmarkId, bookmarks.id))
      .where(this.classifiableFiles(userId));
    return { ...result, frames: await this.countFrames(userId) };
  }
}

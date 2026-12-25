import { eq } from "drizzle-orm";

import { db, KarakeepDBTransaction } from "@karakeep/db";
import { assets, AssetTypes, bookmarks } from "@karakeep/db/schema";
import {
  moveChosenImage,
  resetImageVerdict,
} from "@karakeep/trpc/models/frames.repo";

type DBAssetType = typeof assets.$inferInsert;
export async function updateAsset(
  oldAssetId: string | undefined,
  newAsset: DBAssetType,
  txn: KarakeepDBTransaction,
) {
  // Synchronous: an async callback would commit at its first `await`
  txn.transaction((tx) => {
    const old = oldAssetId
      ? tx.select().from(assets).where(eq(assets.id, oldAssetId)).get()
      : undefined;
    tx.insert(assets).values(newAsset).run();
    if (oldAssetId) {
      // Before the delete, whose "set null" would drop the person's choice
      if (newAsset.bookmarkId && old?.assetType === newAsset.assetType) {
        moveChosenImage(tx, newAsset.bookmarkId, oldAssetId, newAsset.id);
      }
      tx.delete(assets).where(eq(assets.id, oldAssetId)).run();
    }
    // The same size and type is taken to be the same image, downloaded again
    const sameImage =
      old?.size === newAsset.size && old?.contentType === newAsset.contentType;
    if (
      newAsset.bookmarkId &&
      newAsset.assetType === AssetTypes.LINK_BANNER_IMAGE &&
      !sameImage
    ) {
      resetImageVerdict(tx, newAsset.bookmarkId);
    }
  });
}

export async function getBookmarkDetails(bookmarkId: string) {
  const bookmark = await db.query.bookmarks.findFirst({
    where: eq(bookmarks.id, bookmarkId),
    with: {
      link: true,
      assets: true,
    },
  });

  if (!bookmark || !bookmark.link) {
    throw new Error("The bookmark either doesn't exist or is not a link");
  }
  return {
    url: bookmark.link.url,
    userId: bookmark.userId,
    createdAt: bookmark.createdAt,
    crawledAt: bookmark.link.crawledAt,
    probeMetadataAt: bookmark.link.probeMetadataAt,
    screenshotAssetId: bookmark.assets.find(
      (a) => a.assetType == AssetTypes.LINK_SCREENSHOT,
    )?.id,
    pdfAssetId: bookmark.assets.find((a) => a.assetType == AssetTypes.LINK_PDF)
      ?.id,
    imageAssetId: bookmark.assets.find(
      (a) => a.assetType == AssetTypes.LINK_BANNER_IMAGE,
    )?.id,
    fullPageArchiveAssetId: bookmark.assets.find(
      (a) => a.assetType == AssetTypes.LINK_FULL_PAGE_ARCHIVE,
    )?.id,
    videoAssetId: bookmark.assets.find(
      (a) => a.assetType == AssetTypes.LINK_VIDEO,
    )?.id,
    precrawledArchiveAssetId: bookmark.assets
      .filter((a) => a.assetType == AssetTypes.LINK_PRECRAWLED_ARCHIVE)
      .at(-1)?.id,
    contentAssetId: bookmark.assets.find(
      (a) => a.assetType == AssetTypes.LINK_HTML_CONTENT,
    )?.id,
  };
}

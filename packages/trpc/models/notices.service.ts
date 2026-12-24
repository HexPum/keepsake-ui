import type { DB } from "@karakeep/db";
import type { ZNoticeCursor, ZNoticeKind } from "@karakeep/shared/types/frames";

import type { Actor } from "../lib/actor";
import { actorUserId } from "../lib/actor";
import { NoticesRepo } from "./notices.repo";

export class NoticesService {
  private repo: NoticesRepo;

  constructor(db: DB) {
    this.repo = new NoticesRepo(db);
  }

  async list(
    actor: Actor,
    cursor: ZNoticeCursor | null | undefined,
    limit: number,
  ) {
    return await this.repo.list(actorUserId(actor), cursor, limit);
  }

  async count(actor: Actor): Promise<number> {
    return await this.repo.count(actorUserId(actor));
  }

  /** Assumes that the caller's ownership of the File has been checked. */
  async dismiss(
    actor: Actor,
    notice: { bookmarkId: string; kind: ZNoticeKind },
  ): Promise<void> {
    await this.repo.dismiss(actorUserId(actor), [notice]);
  }

  async dismissAll(actor: Actor): Promise<void> {
    await this.repo.dismissAll(actorUserId(actor));
  }
}

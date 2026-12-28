import type { DatabaseSync } from "node:sqlite";
import type { Chat } from "./message-repo.ts";

/** What waits for the user's yes: a plan draft, a meal, deleting a meal, the restrictions of an injury or a goal. */
export type ProposalKind = "plan" | "meal" | "meal_deletion" | "injury" | "goal";

/** `changedAt`: when it was made or last corrected; a correction is a proposal the user has not seen. */
export type Proposal = { kind: ProposalKind; id: number; changedAt: string };

export type ProposalRef = Pick<Proposal, "kind" | "id">;

export type ShownProposal = { changedAt: string; chat: Chat; shownAt: string };

/** Which proposals reached the user, when and in which chat. */
export class ProposalsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** The proposals still pending that were made or corrected since `since`. */
  changedSince(since: Date): Proposal[] {
    const from = since.toISOString();
    return this.db
      .prepare(
        `SELECT 'plan' AS kind, id, created_at AS changed_at FROM plans WHERE user_id = ?1 AND status = 'draft' AND created_at >= ?2
         UNION ALL
         SELECT 'meal', id, created_at FROM meals WHERE user_id = ?1 AND status = 'pending' AND created_at >= ?2
         UNION ALL
         SELECT 'meal_deletion', id, delete_requested_at FROM meals WHERE user_id = ?1 AND delete_requested_at >= ?2
         UNION ALL
         SELECT 'injury', id, updated_at FROM injuries WHERE user_id = ?1 AND status = 'active' AND restrictions_confirmed = 0 AND updated_at >= ?2
         UNION ALL
         SELECT 'goal', id, proposed_at FROM goals WHERE user_id = ?1 AND status = 'proposed' AND proposed_at >= ?2`,
      )
      .all(this.userId, from)
      .map((row) => ({ kind: row.kind as ProposalKind, id: Number(row.id), changedAt: String(row.changed_at) }));
  }

  /** Those of `refs` that still wait for the user's yes, as they are now. */
  pending(refs: ProposalRef[]): Proposal[] {
    return this.changedSince(new Date(0)).filter((p) => refs.some((ref) => ref.kind === p.kind && ref.id === p.id));
  }

  markShown(proposals: Proposal[], chat: Chat, now: Date): void {
    const save = this.db.prepare(
      `INSERT INTO shown_proposals (user_id, kind, ref_id, changed_at, chat, shown_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, kind, ref_id) DO UPDATE SET changed_at = excluded.changed_at, chat = excluded.chat, shown_at = excluded.shown_at`,
    );
    for (const { kind, id, changedAt } of proposals) save.run(this.userId, kind, id, changedAt, chat, now.toISOString());
  }

  shown(kind: ProposalKind, id: number): ShownProposal | null {
    const row = this.db
      .prepare("SELECT changed_at, chat, shown_at FROM shown_proposals WHERE user_id = ? AND kind = ? AND ref_id = ?")
      .get(this.userId, kind, id);
    return row === undefined ? null : { changedAt: String(row.changed_at), chat: row.chat as Chat, shownAt: String(row.shown_at) };
  }
}

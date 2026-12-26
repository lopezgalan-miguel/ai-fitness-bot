import type { DatabaseSync } from "node:sqlite";

export type PlanType = "diet" | "training";
export type PlanStatus = "draft" | "active" | "archived";

export type StoredPlan = {
  id: number;
  type: PlanType;
  version: number;
  status: PlanStatus;
  content: unknown;
  reason: string;
  createdAt: string;
  activatedAt: string | null;
  /** When it was withdrawn for safety, with no other in its place. */
  retiredAt: string | null;
};

const toPlan = (row: Record<string, unknown>): StoredPlan => ({
  id: Number(row.id),
  type: row.type as PlanType,
  version: Number(row.version),
  status: row.status as PlanStatus,
  content: JSON.parse(String(row.content)),
  reason: String(row.reason),
  createdAt: String(row.created_at),
  activatedAt: row.activated_at === null ? null : String(row.activated_at),
  retiredAt: row.retired_at === null ? null : String(row.retired_at),
});

/** Plans are never overwritten: each change is a new version, and only one is active per type. */
export class PlansRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  saveDraft(type: PlanType, content: unknown, reason: string, now: Date = new Date()): { id: number; version: number } {
    const row = this.db
      .prepare("SELECT COALESCE(MAX(version), 0) + 1 AS next FROM plans WHERE user_id = ? AND type = ?")
      .get(this.userId, type);
    const version = Number(row?.next ?? 1);
    const result = this.db
      .prepare(
        `INSERT INTO plans (user_id, type, version, status, content, reason, created_at)
         VALUES (?, ?, ?, 'draft', ?, ?, ?)`,
      )
      .run(this.userId, type, version, JSON.stringify(content), reason, now.toISOString());
    return { id: Number(result.lastInsertRowid), version };
  }

  get(id: number): StoredPlan | null {
    const row = this.db.prepare("SELECT * FROM plans WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toPlan(row);
  }

  getActive(type: PlanType): StoredPlan | null {
    const row = this.db
      .prepare("SELECT * FROM plans WHERE user_id = ? AND type = ? AND status = 'active'")
      .get(this.userId, type);
    return row === undefined ? null : toPlan(row);
  }

  /** The newest pending draft of a type. Activating a plan retires the others, so it is newer than the active one. */
  getLatestDraft(type: PlanType): StoredPlan | null {
    const row = this.db
      .prepare("SELECT * FROM plans WHERE user_id = ? AND type = ? AND status = 'draft' ORDER BY version DESC LIMIT 1")
      .get(this.userId, type);
    return row === undefined ? null : toPlan(row);
  }

  /** Every pending draft of a type, oldest first. */
  listDrafts(type: PlanType): StoredPlan[] {
    return this.db
      .prepare("SELECT * FROM plans WHERE user_id = ? AND type = ? AND status = 'draft' ORDER BY version")
      .all(this.userId, type)
      .map(toPlan);
  }

  /** Archives a plan whatever its status, the active one included: used when it is no longer safe. */
  retire(id: number, now: Date = new Date()): void {
    this.db.prepare("UPDATE plans SET status = 'archived', retired_at = ? WHERE user_id = ? AND id = ?").run(now.toISOString(), this.userId, id);
  }

  /** Every plan of a type that has been active, in the order they were. */
  activated(type: PlanType): StoredPlan[] {
    return this.db
      .prepare("SELECT * FROM plans WHERE user_id = ? AND type = ? AND activated_at IS NOT NULL ORDER BY activated_at, id")
      .all(this.userId, type)
      .map(toPlan);
  }

  /** Archives one draft: one nobody has seen. */
  archiveDraft(id: number): void {
    this.db
      .prepare("UPDATE plans SET status = 'archived' WHERE user_id = ? AND id = ? AND status = 'draft'")
      .run(this.userId, id);
  }

  /** Archives the drafts created since `since`: used when the turn that made them failed. */
  discardDraftsSince(since: Date): void {
    this.db
      .prepare("UPDATE plans SET status = 'archived' WHERE user_id = ? AND status = 'draft' AND created_at >= ?")
      .run(this.userId, since.toISOString());
  }

  /** Activates a draft and archives the previous active plan and every other draft of its type, atomically. */
  activate(id: number, now: Date = new Date()): void {
    const plan = this.get(id);
    if (plan === null) throw new Error(`Plan ${id} not found`);
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("UPDATE plans SET status = 'archived' WHERE user_id = ? AND type = ? AND status IN ('active', 'draft') AND id <> ?")
        .run(this.userId, plan.type, id);
      this.db
        .prepare("UPDATE plans SET status = 'active', activated_at = ? WHERE user_id = ? AND id = ?")
        .run(now.toISOString(), this.userId, id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

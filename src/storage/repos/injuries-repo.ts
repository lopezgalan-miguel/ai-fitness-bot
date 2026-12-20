import type { DatabaseSync } from "node:sqlite";
import type { Injury, InjuryInput, InjuryStatus } from "../../domain/injuries.ts";
import type { Restriction } from "../../domain/training.ts";

const nullableText = (value: unknown) => (value === null || value === undefined ? null : String(value));

const toInjury = (row: Record<string, unknown>): Injury => ({
  id: Number(row.id),
  zone: String(row.zone),
  description: String(row.description),
  diagnosed: Number(row.diagnosed) === 1,
  diagnosis: nullableText(row.diagnosis),
  restrictions: JSON.parse(String(row.restrictions)) as Restriction,
  restrictionsConfirmed: Number(row.restrictions_confirmed) === 1,
  status: String(row.status) as InjuryStatus,
  startedOn: nullableText(row.started_on),
  resolvedOn: nullableText(row.resolved_on),
  createdAt: String(row.created_at),
  updatedAt: String(row.updated_at),
});

/** Stored form of the restrictions: same key order always, so equal restrictions compare equal. */
const restrictionsJson = (r: Restriction) =>
  JSON.stringify({ avoidPatterns: r.avoidPatterns, avoidMuscleGroups: r.avoidMuscleGroups, ...(r.notes === undefined ? {} : { notes: r.notes }) });

export type InjuryPatch = Partial<{ description: string; diagnosed: boolean; diagnosis: string | null; restrictions: Restriction }>;

/**
 * Injuries as the user tells them. Restrictions apply from the moment they are recorded, even while
 * the user has not confirmed them; changing them sends them back to pending.
 */
export class InjuriesRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  record(input: InjuryInput, now: Date = new Date()): number {
    const result = this.db
      .prepare(
        `INSERT INTO injuries (user_id, zone, description, diagnosed, diagnosis, restrictions, restrictions_confirmed,
           status, started_on, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?)`,
      )
      .run(
        this.userId,
        input.zone,
        input.description,
        input.diagnosed ? 1 : 0,
        input.diagnosis ?? null,
        restrictionsJson(input.restrictions),
        input.startedOn ?? null,
        now.toISOString(),
        now.toISOString(),
      );
    return Number(result.lastInsertRowid);
  }

  get(id: number): Injury | null {
    const row = this.db.prepare("SELECT * FROM injuries WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toInjury(row);
  }

  listActive(): Injury[] {
    return this.db
      .prepare("SELECT * FROM injuries WHERE user_id = ? AND status = 'active' ORDER BY id")
      .all(this.userId)
      .map(toInjury);
  }

  /** Every injury, resolved ones included, oldest first. */
  list(): Injury[] {
    return this.db.prepare("SELECT * FROM injuries WHERE user_id = ? ORDER BY id").all(this.userId).map(toInjury);
  }

  /** Applies the given fields. New restrictions go back to pending confirmation. Null if the injury does not exist. */
  update(id: number, patch: InjuryPatch, now: Date = new Date()): Injury | null {
    const current = this.get(id);
    if (current === null) return null;
    const restrictions = patch.restrictions ?? current.restrictions;
    const changed = restrictionsJson(restrictions) !== restrictionsJson(current.restrictions);
    this.db
      .prepare(
        `UPDATE injuries SET description = ?, diagnosed = ?, diagnosis = ?, restrictions = ?,
           restrictions_confirmed = ?, updated_at = ?
         WHERE user_id = ? AND id = ?`,
      )
      .run(
        patch.description ?? current.description,
        (patch.diagnosed ?? current.diagnosed) ? 1 : 0,
        patch.diagnosis === undefined ? current.diagnosis : patch.diagnosis,
        restrictionsJson(restrictions),
        changed ? 0 : current.restrictionsConfirmed ? 1 : 0,
        now.toISOString(),
        this.userId,
        id,
      );
    return this.get(id);
  }

  /**
   * Applies the patch and, with `resolvedOn`, marks the injury as resolved, all in one transaction:
   * either both happen or neither does. Null if the injury does not exist.
   */
  updateAndResolve(id: number, patch: InjuryPatch, resolvedOn: string | null, now: Date = new Date()): Injury | null {
    if (this.get(id) === null) return null;
    this.db.exec("BEGIN");
    try {
      if (Object.keys(patch).length > 0) this.update(id, patch, now);
      if (resolvedOn !== null) this.resolve(id, resolvedOn, now);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
    return this.get(id);
  }

  /** Marks the injury as resolved on `date` (AAAA-MM-DD). */
  resolve(id: number, date: string, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE injuries SET status = 'resolved', resolved_on = ?, updated_at = ? WHERE user_id = ? AND id = ?")
      .run(date, now.toISOString(), this.userId, id);
  }

  confirmRestrictions(id: number, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE injuries SET restrictions_confirmed = 1, updated_at = ? WHERE user_id = ? AND id = ?")
      .run(now.toISOString(), this.userId, id);
  }
}

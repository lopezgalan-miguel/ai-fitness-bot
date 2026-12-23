import type { DatabaseSync } from "node:sqlite";
import type { Measures } from "../../domain/body.ts";

export type Measurement = { date: string } & Measures;

const COLUMNS = [["weightKg", "weight_kg"], ["waistCm", "waist_cm"], ["hipCm", "hip_cm"], ["bodyFatPct", "body_fat_pct"]] as const;

/** The user's body measurements, one row per local day. */
export class MeasurementsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Another save on the same day completes and corrects it: what it does not bring stays. */
  save(date: string, measures: Measures, now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO body_measurements (user_id, date, weight_kg, waist_cm, hip_cm, body_fat_pct, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, date) DO UPDATE SET
           weight_kg = coalesce(excluded.weight_kg, weight_kg), waist_cm = coalesce(excluded.waist_cm, waist_cm),
           hip_cm = coalesce(excluded.hip_cm, hip_cm), body_fat_pct = coalesce(excluded.body_fat_pct, body_fat_pct),
           updated_at = excluded.updated_at`,
      )
      .run(this.userId, date, ...COLUMNS.map(([key]) => measures[key] ?? null), now.toISOString());
  }

  /** Oldest first. */
  list(): Measurement[] {
    return this.db
      .prepare("SELECT * FROM body_measurements WHERE user_id = ? ORDER BY date")
      .all(this.userId)
      .map((row) => ({
        date: String(row.date),
        ...Object.fromEntries(COLUMNS.flatMap(([key, column]) => (row[column] === null ? [] : [[key, Number(row[column])]]))),
      }));
  }
}

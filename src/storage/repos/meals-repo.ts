import type { DatabaseSync } from "node:sqlite";
import { localIsoDate } from "../../domain/dates.ts";
import type { Totals } from "../../domain/diet.ts";
import type { MealConfidence, MealItem, MealOrigin } from "../../domain/meals.ts";

export type MealInput = {
  description: string;
  eatenAt: Date;
  items: MealItem[];
  /** Computed by code from the items (mealTotals). */
  totals: Totals;
  origin: MealOrigin;
  confidence: MealConfidence;
};

export type StoredMeal = Omit<MealInput, "eatenAt"> & {
  id: number;
  eatenAt: string;
  status: "pending" | "confirmed";
  createdAt: string;
  confirmedAt: string | null;
};

const toMeal = (row: Record<string, unknown>): StoredMeal => ({
  id: Number(row.id),
  description: String(row.description),
  eatenAt: String(row.eaten_at),
  items: JSON.parse(String(row.items)) as MealItem[],
  totals: { kcal: Number(row.kcal), proteinG: Number(row.protein_g), carbsG: Number(row.carbs_g), fatG: Number(row.fat_g) },
  origin: row.origin as MealOrigin,
  confidence: row.confidence as MealConfidence,
  status: row.status as StoredMeal["status"],
  createdAt: String(row.created_at),
  confirmedAt: row.confirmed_at === null ? null : String(row.confirmed_at),
});

const DAY_MS = 86_400_000;

/** The user's meals. Pending until the user confirms them; only confirmed ones count. */
export class MealsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  savePending(input: MealInput, now: Date = new Date()): StoredMeal {
    const { totals } = input;
    const result = this.db
      .prepare(
        `INSERT INTO meals (user_id, eaten_at, description, items, kcal, protein_g, carbs_g, fat_g, origin, confidence, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`,
      )
      .run(
        this.userId,
        input.eatenAt.toISOString(),
        input.description,
        JSON.stringify(input.items),
        totals.kcal,
        totals.proteinG,
        totals.carbsG,
        totals.fatG,
        input.origin,
        input.confidence,
        now.toISOString(),
      );
    return this.get(Number(result.lastInsertRowid)) as StoredMeal;
  }

  /**
   * A correction of a pending meal: its new values, dated now, so it must be shown to the user again
   * before it can be confirmed. Null if the meal is not pending.
   */
  replacePending(id: number, input: MealInput, now: Date = new Date()): StoredMeal | null {
    const { totals } = input;
    const result = this.db
      .prepare(
        `UPDATE meals SET eaten_at = ?, description = ?, items = ?, kcal = ?, protein_g = ?, carbs_g = ?, fat_g = ?,
           origin = ?, confidence = ?, created_at = ?
         WHERE id = ? AND user_id = ? AND status = 'pending'`,
      )
      .run(
        input.eatenAt.toISOString(),
        input.description,
        JSON.stringify(input.items),
        totals.kcal,
        totals.proteinG,
        totals.carbsG,
        totals.fatG,
        input.origin,
        input.confidence,
        now.toISOString(),
        id,
        this.userId,
      );
    return Number(result.changes) === 0 ? null : this.get(id);
  }

  get(id: number): StoredMeal | null {
    const row = this.db.prepare("SELECT * FROM meals WHERE id = ? AND user_id = ?").get(id, this.userId);
    return row === undefined ? null : toMeal(row);
  }

  latestPending(): StoredMeal | null {
    const row = this.db
      .prepare("SELECT * FROM meals WHERE user_id = ? AND status = 'pending' ORDER BY created_at DESC, id DESC LIMIT 1")
      .get(this.userId);
    return row === undefined ? null : toMeal(row);
  }

  confirm(id: number, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE meals SET status = 'confirmed', confirmed_at = ? WHERE id = ? AND user_id = ? AND status = 'pending'")
      .run(now.toISOString(), id, this.userId);
  }

  /** Confirmed meals eaten between two local dates (both included), in order. */
  listConfirmed(fromDate: string, toDate: string, timezone: string): StoredMeal[] {
    // A local day is at most 14 h away from UTC: a day either side covers it, then the exact filter.
    const from = new Date(Date.parse(`${fromDate}T00:00:00Z`) - DAY_MS).toISOString();
    const to = new Date(Date.parse(`${toDate}T00:00:00Z`) + 2 * DAY_MS).toISOString();
    return this.db
      .prepare(
        `SELECT * FROM meals WHERE user_id = ? AND status = 'confirmed' AND eaten_at >= ? AND eaten_at < ?
         ORDER BY eaten_at, id`,
      )
      .all(this.userId, from, to)
      .map(toMeal)
      .filter((meal) => {
        const day = localIsoDate(new Date(meal.eatenAt), timezone);
        return day >= fromDate && day <= toDate;
      });
  }

  /** The pending meals of a turn that failed: the user never saw them. */
  discardPendingSince(since: Date): void {
    this.db
      .prepare("DELETE FROM meals WHERE user_id = ? AND status = 'pending' AND created_at >= ?")
      .run(this.userId, since.toISOString());
  }
}

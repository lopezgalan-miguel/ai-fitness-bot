import type { DatabaseSync } from "node:sqlite";
import type { FoodRef } from "../../domain/foods.ts";

export type SavedPrice = { pricePerKg: number; origin: "user" | "web"; sourceUrl: string | null };

/** Prices saved by chat, by food: the user's, or an estimate from the web with its address. */
export class FoodPricesRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  get(ref: FoodRef): SavedPrice | null {
    const row = this.db
      .prepare("SELECT price_per_kg, origin, source_url FROM food_prices WHERE user_id = ? AND food_ref = ?")
      .get(this.userId, ref);
    if (row === undefined) return null;
    return {
      pricePerKg: Number(row.price_per_kg),
      origin: String(row.origin) as SavedPrice["origin"],
      sourceUrl: row.source_url === null ? null : String(row.source_url),
    };
  }

  /** The user's price replaces any other. */
  saveUser(ref: FoodRef, pricePerKg: number, now: Date = new Date()): void {
    this.save(ref, { pricePerKg, origin: "user", sourceUrl: null }, now);
  }

  /** A web price never replaces the user's: false, and nothing is written. */
  saveWeb(ref: FoodRef, pricePerKg: number, sourceUrl: string, now: Date = new Date()): boolean {
    if (this.get(ref)?.origin === "user") return false;
    this.save(ref, { pricePerKg, origin: "web", sourceUrl }, now);
    return true;
  }

  private save(ref: FoodRef, { pricePerKg, origin, sourceUrl }: SavedPrice, now: Date): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO food_prices (user_id, food_ref, price_per_kg, origin, source_url, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(this.userId, ref, pricePerKg, origin, sourceUrl, now.toISOString());
  }
}

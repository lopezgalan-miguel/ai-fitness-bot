import type { DatabaseSync } from "node:sqlite";

const DAY_MS = 86_400_000;

/** Cache of Open Prices lookups (ODbL data, in its own table). A null price is a remembered miss. */
export class PricesRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  get(key: string, maxAgeDays: number, now: Date = new Date()): { pricePerKg: number | null; samples: number } | undefined {
    const row = this.db
      .prepare("SELECT price_per_kg, samples, fetched_at FROM prices_open WHERE user_id = ? AND price_key = ?")
      .get(this.userId, key);
    if (row === undefined) return undefined;
    if (now.getTime() - Date.parse(String(row.fetched_at)) > maxAgeDays * DAY_MS) return undefined;
    return { pricePerKg: row.price_per_kg === null ? null : Number(row.price_per_kg), samples: Number(row.samples) };
  }

  save(key: string, pricePerKg: number | null, samples: number, now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO prices_open (user_id, price_key, price_per_kg, samples, fetched_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(this.userId, key, pricePerKg, samples, now.toISOString());
  }
}

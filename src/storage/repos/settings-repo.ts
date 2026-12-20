import type { DatabaseSync } from "node:sqlite";

export class SettingsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  get(key: string): string | null {
    const row = this.db
      .prepare("SELECT value FROM settings WHERE user_id = ? AND key = ?")
      .get(this.userId, key);
    return row === undefined ? null : String(row.value);
  }

  set(key: string, value: string): void {
    this.db
      .prepare(
        `INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?)
         ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`,
      )
      .run(this.userId, key, value);
  }

  delete(key: string): void {
    this.db.prepare("DELETE FROM settings WHERE user_id = ? AND key = ?").run(this.userId, key);
  }
}

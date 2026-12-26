import type { DatabaseSync } from "node:sqlite";

/** `no_training`: the user did not train that day. `meals_closed`: there are no more meals of that day to log. */
export type DayMark = "no_training" | "meals_closed";

/** What the user says of a day that is not a log: it stops the questions and tells «no» from «not logged». */
export class DayMarksRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  set(date: string, kind: DayMark, now: Date = new Date()): void {
    this.db.prepare("INSERT OR IGNORE INTO day_marks (user_id, date, kind, created_at) VALUES (?, ?, ?, ?)").run(this.userId, date, kind, now.toISOString());
  }

  clear(date: string, kind: DayMark): void {
    this.db.prepare("DELETE FROM day_marks WHERE user_id = ? AND date = ? AND kind = ?").run(this.userId, date, kind);
  }

  /** The dates with a mark between two, both included. */
  dates(kind: DayMark, from: string, to: string): Set<string> {
    const rows = this.db
      .prepare("SELECT date FROM day_marks WHERE user_id = ? AND kind = ? AND date BETWEEN ? AND ? ORDER BY date")
      .all(this.userId, kind, from, to);
    return new Set(rows.map((row) => String(row.date)));
  }

  /** Those of a turn that failed: the user will say it again. */
  discardSince(since: Date): void {
    this.db.prepare("DELETE FROM day_marks WHERE user_id = ? AND created_at >= ?").run(this.userId, since.toISOString());
  }
}

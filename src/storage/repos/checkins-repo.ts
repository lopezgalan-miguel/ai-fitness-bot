import type { DatabaseSync } from "node:sqlite";
import type { Adjustment, CheckinAnswers, CheckinWeek, GoalEvaluation } from "../../domain/checkin.ts";

export type CheckinStatus = "asked" | "answered" | "done" | "skipped";
export type Checkin = {
  id: number;
  /** Local date it was asked on. */
  date: string;
  status: CheckinStatus;
  week: CheckinWeek;
  answers: CheckinAnswers | null;
  evaluation: GoalEvaluation | null;
  summary: string | null;
  adjustments: Adjustment[];
  /** The plan drafts made with it: the user accepted those that got activated. */
  planIds: number[];
  askedAt: string;
};

const json = <T>(value: unknown, empty: T): T => (value === null ? empty : (JSON.parse(String(value)) as T));
const toCheckin = (row: Record<string, unknown>): Checkin => ({
  id: Number(row.id),
  date: String(row.date),
  status: row.status as CheckinStatus,
  week: JSON.parse(String(row.week)) as CheckinWeek,
  answers: json<CheckinAnswers | null>(row.answers, null),
  evaluation: json<GoalEvaluation | null>(row.evaluation, null),
  summary: row.summary === null ? null : String(row.summary),
  adjustments: json<Adjustment[]>(row.adjustments, []),
  planIds: json<number[]>(row.plan_ids, []),
  askedAt: String(row.asked_at),
});

export class CheckinsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Opens a check-in; one still unfinished is left behind. */
  open(date: string, week: CheckinWeek, now: Date = new Date()): number {
    this.db.prepare("UPDATE checkins SET status = 'skipped' WHERE user_id = ? AND status IN ('asked', 'answered')").run(this.userId);
    const result = this.db
      .prepare("INSERT INTO checkins (user_id, date, status, week, asked_at) VALUES (?, ?, 'asked', ?, ?)")
      .run(this.userId, date, JSON.stringify(week), now.toISOString());
    return Number(result.lastInsertRowid);
  }

  /** The check-in under way, if any. */
  current(): Checkin | null {
    const row = this.db
      .prepare("SELECT * FROM checkins WHERE user_id = ? AND status IN ('asked', 'answered') ORDER BY id DESC LIMIT 1")
      .get(this.userId);
    return row === undefined ? null : toCheckin(row);
  }

  recordAnswers(id: number, answers: CheckinAnswers, evaluation: GoalEvaluation | null, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE checkins SET status = 'answered', answers = ?, evaluation = ?, answered_at = ? WHERE user_id = ? AND id = ?")
      .run(JSON.stringify(answers), evaluation === null ? null : JSON.stringify(evaluation), now.toISOString(), this.userId, id);
  }

  complete(id: number, result: { summary: string; adjustments: Adjustment[]; planIds: number[] }, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE checkins SET status = 'done', summary = ?, adjustments = ?, plan_ids = ?, completed_at = ? WHERE user_id = ? AND id = ?")
      .run(result.summary, JSON.stringify(result.adjustments), JSON.stringify(result.planIds), now.toISOString(), this.userId, id);
  }

  /** Finished check-ins, newest first. */
  recent(limit: number): Checkin[] {
    return this.db
      .prepare("SELECT * FROM checkins WHERE user_id = ? AND status = 'done' ORDER BY date DESC, id DESC LIMIT ?")
      .all(this.userId, limit)
      .map(toCheckin);
  }

  /** Every check-in the user answered, oldest first, finished or not: their weights are data all the same. */
  answered(): Checkin[] {
    return this.db
      .prepare("SELECT * FROM checkins WHERE user_id = ? AND answers IS NOT NULL ORDER BY date, id")
      .all(this.userId)
      .map(toCheckin);
  }
}

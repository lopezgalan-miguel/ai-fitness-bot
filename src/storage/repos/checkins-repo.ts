import type { DatabaseSync } from "node:sqlite";
import { shiftDate } from "../../domain/schedule.ts";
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

/** Days a check-in waits for its answer, or takes a late weight; later, a new one makes more sense. */
const OPEN_DAYS = 3;

/** The check-in waiting for an answer or for its end, unless it is too old. */
export function openCheckin(checkins: CheckinsRepo, today: string): Checkin | null {
  const current = checkins.current();
  return current !== null && current.date >= shiftDate(today, -OPEN_DAYS) ? current : null;
}

/** The last one finished, if recent, and without a weight: the only thing it still takes. */
export function closedWithoutWeight(checkins: CheckinsRepo, today: string): Checkin | null {
  const last = checkins.recent(1)[0];
  return last !== undefined && last.date >= shiftDate(today, -OPEN_DAYS) && last.answers?.weightKg === undefined ? last : null;
}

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

  /** Stores the answers; a finished check-in stays finished. */
  recordAnswers(id: number, answers: CheckinAnswers, evaluation: GoalEvaluation | null, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE checkins SET status = CASE status WHEN 'done' THEN 'done' ELSE 'answered' END, answers = ?, evaluation = ?, answered_at = ? WHERE user_id = ? AND id = ?")
      .run(JSON.stringify(answers), evaluation === null ? null : JSON.stringify(evaluation), now.toISOString(), this.userId, id);
  }

  complete(id: number, result: { summary: string; adjustments: Adjustment[]; planIds: number[] }, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE checkins SET status = 'done', summary = ?, adjustments = ?, plan_ids = ?, completed_at = ? WHERE user_id = ? AND id = ?")
      .run(result.summary, JSON.stringify(result.adjustments), JSON.stringify(result.planIds), now.toISOString(), this.userId, id);
  }

  /** Opens again those finished since `since`: the turn failed and the user never saw how they ended. */
  reopenSince(since: Date): void {
    this.db
      .prepare(
        `UPDATE checkins SET status = 'answered', summary = NULL, adjustments = NULL, plan_ids = NULL, completed_at = NULL
         WHERE user_id = ? AND status = 'done' AND completed_at >= ?`,
      )
      .run(this.userId, since.toISOString());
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

import type { DatabaseSync } from "node:sqlite";
import { fromCron, toCron, type Schedule } from "../../domain/schedule.ts";

export const REMINDER_TYPES = ["workout", "meal", "log", "checkin"] as const;
export type ReminderType = (typeof REMINDER_TYPES)[number];

export type ReminderInput = {
  type: ReminderType;
  schedule: Schedule;
  /** The user's own words for a meal reminder; null: the default text. */
  text: string | null;
  /** The user asked for this very time, although it falls in the quiet hours. */
  ignoreQuiet: boolean;
};
/** `since`: only what falls due after it counts. */
export type Reminder = ReminderInput & { id: number; active: boolean; since: string };

/** The author's choice: Sundays at 9:00. The user can change it by chat. */
export const DEFAULT_CHECKIN: Schedule = { time: "09:00", days: ["sun"] };

const toReminder = (row: Record<string, unknown>): Reminder => ({
  id: Number(row.id),
  type: row.type as ReminderType,
  schedule: fromCron(String(row.cron)),
  text: row.text === null ? null : String(row.text),
  ignoreQuiet: Number(row.ignore_quiet) === 1,
  active: Number(row.active) === 1,
  since: String(row.since),
});

export class RemindersRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  save({ type, schedule, text, ignoreQuiet }: ReminderInput, now: Date = new Date()): Reminder {
    const result = this.db
      .prepare("INSERT INTO reminders (user_id, type, cron, text, ignore_quiet, active, since) VALUES (?, ?, ?, ?, ?, 1, ?)")
      .run(this.userId, type, toCron(schedule), text, ignoreQuiet ? 1 : 0, now.toISOString());
    return this.get(Number(result.lastInsertRowid)) as Reminder;
  }

  /** Changes a reminder and turns it on; it counts from now, so an earlier time today is not sent at once. */
  update(id: number, { type, schedule, text, ignoreQuiet }: ReminderInput, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE reminders SET type = ?, cron = ?, text = ?, ignore_quiet = ?, active = 1, since = ? WHERE user_id = ? AND id = ?")
      .run(type, toCron(schedule), text, ignoreQuiet ? 1 : 0, now.toISOString(), this.userId, id);
  }

  get(id: number): Reminder | null {
    const row = this.db.prepare("SELECT * FROM reminders WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toReminder(row);
  }

  list(): Reminder[] {
    return this.db.prepare("SELECT * FROM reminders WHERE user_id = ? ORDER BY id").all(this.userId).map(toReminder);
  }

  /** The check-in is turned off instead of deleted, so a restart does not bring it back. */
  delete(id: number): boolean {
    const off = this.db.prepare("UPDATE reminders SET active = 0 WHERE user_id = ? AND id = ? AND type = 'checkin'").run(this.userId, id);
    if (Number(off.changes) > 0) return true;
    return Number(this.db.prepare("DELETE FROM reminders WHERE user_id = ? AND id = ?").run(this.userId, id).changes) > 0;
  }

  markRun(id: number, due: Date): void {
    this.db.prepare("UPDATE reminders SET since = ? WHERE user_id = ? AND id = ?").run(due.toISOString(), this.userId, id);
  }

  /** The weekly check-in exists from the first start. */
  ensureCheckin(now: Date = new Date()): void {
    if (this.list().some((reminder) => reminder.type === "checkin")) return;
    this.save({ type: "checkin", schedule: DEFAULT_CHECKIN, text: null, ignoreQuiet: false }, now);
  }
}

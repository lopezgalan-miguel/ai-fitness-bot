import type { DatabaseSync } from "node:sqlite";
import { fromCron, toCron, type Schedule } from "../../domain/schedule.ts";

export const REMINDER_TYPES = ["workout", "meal", "log", "checkin", "report"] as const;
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
/** The month before, on the first of each month. */
export const DEFAULT_REPORT: Schedule = { time: "09:00", days: [], monthDay: 1 };
/** What is missing of the day, before the quiet hours. */
export const DEFAULT_LOG: Schedule = { time: "21:30", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] };

/** The bot brings these itself. There is one of each: turned off, it stays, so a restart does not bring it back. */
const DEFAULTS = [["checkin", DEFAULT_CHECKIN], ["report", DEFAULT_REPORT], ["log", DEFAULT_LOG]] as const;
export const isSingle = (type: ReminderType): boolean => DEFAULTS.some(([own]) => own === type);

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

  /** One of the bot's own is turned off instead of deleted, unless there is another of its type. */
  delete(id: number): boolean {
    const reminder = this.get(id);
    if (reminder === null) return false;
    const last = this.list().filter(({ type }) => type === reminder.type).length === 1;
    this.db
      .prepare(isSingle(reminder.type) && last ? "UPDATE reminders SET active = 0 WHERE user_id = ? AND id = ?" : "DELETE FROM reminders WHERE user_id = ? AND id = ?")
      .run(this.userId, id);
    return true;
  }

  markRun(id: number, due: Date): void {
    this.db.prepare("UPDATE reminders SET since = ? WHERE user_id = ? AND id = ?").run(due.toISOString(), this.userId, id);
  }

  /** The check-in, the report and the question of the day exist from the first start. */
  ensureDefaults(now: Date = new Date()): void {
    const existing = new Set(this.list().map(({ type }) => type));
    for (const [type, schedule] of DEFAULTS) {
      if (!existing.has(type)) this.save({ type, schedule, text: null, ignoreQuiet: false }, now);
    }
  }
}

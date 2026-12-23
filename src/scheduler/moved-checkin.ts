import { localIsoDate } from "../domain/dates.ts";
import { lastDue, nextDue } from "../domain/schedule.ts";
import type { Reminder } from "../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";

const MOVED_SETTING = "checkin_moved";

/** One weekly check-in, that of the local date `skip`, comes at `at` instead; null: it was opened by hand. */
export type MovedCheckin = { skip: string; at: string | null; ignoreQuiet: boolean };

export function movedCheckin(settings: SettingsRepo): MovedCheckin | null {
  const stored = settings.get(MOVED_SETTING);
  return stored === null ? null : (JSON.parse(stored) as MovedCheckin);
}

export const saveMovedCheckin = (settings: SettingsRepo, moved: MovedCheckin) => settings.set(MOVED_SETTING, JSON.stringify(moved));

/** Where the moved one is still to come: its instant; null if there is none. */
export function movedTo(settings: SettingsRepo, now: Date): Date | null {
  const at = movedCheckin(settings)?.at ?? null;
  return at !== null && Date.parse(at) > now.getTime() ? new Date(at) : null;
}

/** The last time a reminder was due, with the one check-in the user moved in its new place. */
export function lastDueOf(reminder: Reminder, settings: SettingsRepo, now: Date, timeZone: string): { due: Date; ignoreQuiet: boolean } | null {
  const moved = reminder.type === "checkin" ? movedCheckin(settings) : null;
  const usual = lastDue(reminder.schedule, now, timeZone);
  const found = usual === null || localIsoDate(usual, timeZone) === moved?.skip ? [] : [{ due: usual, ignoreQuiet: reminder.ignoreQuiet }];
  if (moved !== null && moved.at !== null && Date.parse(moved.at) <= now.getTime()) {
    found.push({ due: new Date(moved.at), ignoreQuiet: moved.ignoreQuiet });
  }
  return found.sort((a, b) => b.due.getTime() - a.due.getTime())[0] ?? null;
}

/** The weekly check-in a move replaces: the one already moved while it is still to come, else the next. */
export function replacedCheckin(reminder: Reminder, settings: SettingsRepo, now: Date, timeZone: string): { skip: string; following: Date } {
  const moved = movedCheckin(settings);
  const next = nextDue(reminder.schedule, now, timeZone);
  const after = nextDue(reminder.schedule, next, timeZone);
  const isSkipped = localIsoDate(next, timeZone) === moved?.skip;
  if (moved !== null && movedTo(settings, now) !== null) return { skip: moved.skip, following: isSkipped ? after : next };
  return isSkipped
    ? { skip: localIsoDate(after, timeZone), following: nextDue(reminder.schedule, after, timeZone) }
    : { skip: localIsoDate(next, timeZone), following: after };
}

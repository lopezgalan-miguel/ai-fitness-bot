import { z } from "zod";
import { localIsoDate } from "./dates.ts";
import { WEEKDAYS } from "./profile.ts";

type Weekday = (typeof WEEKDAYS)[number];

export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa una hora HH:MM, de 00:00 a 23:59");

/** A local time on some days of the week: all that a reminder needs. */
export type Schedule = { time: string; days: Weekday[] };

const DAY_MS = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");
/** Cron counts from Sunday (0); WEEKDAYS starts on Monday. */
const cronDay = (day: Weekday) => (WEEKDAYS.indexOf(day) + 1) % 7;

/** The five-field cron expression a schedule is stored as. */
export function toCron({ time, days }: Schedule): string {
  const [hour, minute] = localTimeSchema.parse(time).split(":").map(Number);
  const list = new Set(days).size === 7 ? "*" : [...new Set(days.map(cronDay))].sort().join(",");
  return `${minute} ${hour} * * ${list}`;
}

/** Reads back what `toCron` writes; anything else is not a schedule of the bot. */
export function fromCron(expression: string): Schedule {
  const match = /^(\d{1,2}) (\d{1,2}) \* \* (\*|[0-6](?:,[0-6])*)$/.exec(expression);
  const time = match === null ? "" : `${pad(Number(match[2]))}:${pad(Number(match[1]))}`;
  if (match === null || !localTimeSchema.safeParse(time).success) throw new Error(`Expresión cron no admitida: ${expression}`);
  const numbers = match[3] === "*" ? null : (match[3] as string).split(",").map(Number);
  return { time, days: WEEKDAYS.filter((day) => numbers === null || numbers.includes(cronDay(day))) };
}

/** The local time (HH:MM) of an instant. */
export function localTime(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(at);
}

/** The weekday of a calendar date (AAAA-MM-DD). */
export function weekdayOf(date: string): Weekday {
  return WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7] as Weekday;
}

/** A calendar date some days away. */
export function shiftDate(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

/** How far the zone's clock is ahead of UTC at an instant, in ms. */
function offsetAt(at: number, timeZone: string): number {
  const date = new Date(at);
  return Date.parse(`${localIsoDate(date, timeZone)}T${localTime(date, timeZone)}:00Z`) - Math.floor(at / 60_000) * 60_000;
}

/** The instant of a local date and time. An hour repeated by the clock change gives always the same one. */
export function instantOf(date: string, time: string, timeZone: string): Date {
  const wall = Date.parse(`${date}T${time}:00Z`);
  const guess = wall - offsetAt(wall, timeZone);
  return new Date(wall - offsetAt(guess, timeZone));
}

/** The last time a schedule was due, up to `now` included; null without days. */
export function lastDue({ time, days }: Schedule, now: Date, timeZone: string): Date | null {
  const today = localIsoDate(now, timeZone);
  for (let back = 0; back <= 7; back += 1) {
    const date = shiftDate(today, -back);
    if (!days.includes(weekdayOf(date))) continue;
    const at = instantOf(date, time, timeZone);
    if (at.getTime() <= now.getTime()) return at;
  }
  return null;
}

/** The first time a schedule falls due after an instant. */
export function nextDue({ time, days }: Schedule, after: Date, timeZone: string): Date {
  const today = localIsoDate(after, timeZone);
  for (let ahead = 0; ahead <= 8; ahead += 1) {
    const date = shiftDate(today, ahead);
    const at = instantOf(date, time, timeZone);
    if (days.includes(weekdayOf(date)) && at.getTime() > after.getTime()) return at;
  }
  throw new Error("El horario no tiene días");
}

/** When the bot does not write on its own, in local time: `from` included, `to` not. Equal: never. */
export type QuietHours = { from: string; to: string };

export function isQuiet(time: string, { from, to }: QuietHours): boolean {
  return from <= to ? time >= from && time < to : time >= from || time < to;
}

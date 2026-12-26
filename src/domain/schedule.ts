import { z } from "zod";
import { localIsoDate } from "./dates.ts";
import { WEEKDAYS } from "./profile.ts";

type Weekday = (typeof WEEKDAYS)[number];

export const localTimeSchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Usa una hora HH:MM, de 00:00 a 23:59");

/** From 1 to 28, which every month has, or its last day. */
export type MonthDay = number | "last";
export const monthDaySchema = z.union([z.number().int().min(1).max(28), z.literal("last")]);
/** A local time on some days of the week or, with `monthDay` (and no days), once a month. */
export type Schedule = { time: string; days: Weekday[]; monthDay?: MonthDay };

const DAY_MS = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");
/** Cron counts from Sunday (0); WEEKDAYS starts on Monday. */
const cronDay = (day: Weekday) => (WEEKDAYS.indexOf(day) + 1) % 7;

/** The five-field cron expression a schedule is stored as; "L" is the last day of the month. */
export function toCron({ time, days, monthDay }: Schedule): string {
  const [hour, minute] = localTimeSchema.parse(time).split(":").map(Number);
  if (monthDay !== undefined) return `${minute} ${hour} ${monthDay === "last" ? "L" : monthDay} * *`;
  const list = new Set(days).size === 7 ? "*" : [...new Set(days.map(cronDay))].sort().join(",");
  return `${minute} ${hour} * * ${list}`;
}

/** Reads back what `toCron` writes; anything else is not a schedule of the bot. */
export function fromCron(expression: string): Schedule {
  const match = /^(\d{1,2}) (\d{1,2}) (\*|L|\d{1,2}) \* (\*|[0-6](?:,[0-6])*)$/.exec(expression);
  const time = match === null ? "" : `${pad(Number(match[2]))}:${pad(Number(match[1]))}`;
  if (match === null || !localTimeSchema.safeParse(time).success) throw new Error(`Expresión cron no admitida: ${expression}`);
  if (match[3] !== "*") {
    const monthDay = monthDaySchema.safeParse(match[3] === "L" ? "last" : Number(match[3]));
    if (!monthDay.success || match[4] !== "*") throw new Error(`Expresión cron no admitida: ${expression}`);
    return { time, days: [], monthDay: monthDay.data };
  }
  const numbers = match[4] === "*" ? null : (match[4] as string).split(",").map(Number);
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

/** Whether a schedule has something on a calendar date. */
function isOn({ days, monthDay }: Schedule, date: string): boolean {
  if (monthDay === undefined) return days.includes(weekdayOf(date));
  return monthDay === "last" ? shiftDate(date, 1).endsWith("-01") : Number(date.slice(8)) === monthDay;
}
/** Days to look through to find the next or the last date of a schedule. */
const reach = ({ monthDay }: Schedule) => (monthDay === undefined ? 7 : 31);

/** The last time a schedule was due, up to `now` included; null without days. */
export function lastDue(schedule: Schedule, now: Date, timeZone: string): Date | null {
  const today = localIsoDate(now, timeZone);
  for (let back = 0; back <= reach(schedule); back += 1) {
    const date = shiftDate(today, -back);
    if (!isOn(schedule, date)) continue;
    const at = instantOf(date, schedule.time, timeZone);
    if (at.getTime() <= now.getTime()) return at;
  }
  return null;
}

/** The first time a schedule falls due after an instant. */
export function nextDue(schedule: Schedule, after: Date, timeZone: string): Date {
  const today = localIsoDate(after, timeZone);
  for (let ahead = 0; ahead <= reach(schedule) + 1; ahead += 1) {
    const date = shiftDate(today, ahead);
    const at = instantOf(date, schedule.time, timeZone);
    if (isOn(schedule, date) && at.getTime() > after.getTime()) return at;
  }
  throw new Error("El horario no tiene días");
}

/** When the bot does not write on its own, in local time: `from` included, `to` not. Equal: never. */
export type QuietHours = { from: string; to: string };

export function isQuiet(time: string, { from, to }: QuietHours): boolean {
  return from <= to ? time >= from && time < to : time >= from || time < to;
}

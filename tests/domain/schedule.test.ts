import { describe, expect, it } from "vitest";
import { fromCron, isQuiet, lastDue, localTime, toCron, type Schedule } from "../../src/domain/schedule.ts";

const TZ = "Europe/Madrid";
const daily = (time: string): Schedule => ({ time, days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] });
const due = (schedule: Schedule, now: string) => lastDue(schedule, new Date(now), TZ)?.toISOString();

describe("cron", () => {
  it("stores a time and its weekdays as a five-field expression, and reads it back", () => {
    expect(toCron({ time: "09:00", days: ["sun"] })).toBe("0 9 * * 0");
    expect(toCron({ time: "07:30", days: ["thu", "mon"] })).toBe("30 7 * * 1,4");
    expect(toCron(daily("14:05"))).toBe("5 14 * * *");
    expect(fromCron("30 7 * * 1,4")).toEqual({ time: "07:30", days: ["mon", "thu"] });
    expect(fromCron("5 14 * * *")).toEqual(daily("14:05"));
    expect(() => fromCron("*/5 * * * *")).toThrow(/cron/);
    expect(() => fromCron("0 25 * * *")).toThrow(/cron/);
  });
});

describe("lastDue", () => {
  it("gives the last time it was due, in Madrid", () => {
    // Thursday 15 January 2026, winter: 9:00 is 8:00 UTC.
    expect(due(daily("09:00"), "2026-01-15T08:00:00Z")).toBe("2026-01-15T08:00:00.000Z");
    expect(due(daily("09:00"), "2026-01-15T07:59:59Z")).toBe("2026-01-14T08:00:00.000Z");
    expect(due({ time: "09:00", days: ["sun"] }, "2026-01-15T12:00:00Z")).toBe("2026-01-11T08:00:00.000Z");
    expect(due({ time: "09:00", days: ["thu"] }, "2026-01-15T07:00:00Z")).toBe("2026-01-08T08:00:00.000Z");
  });

  it("uses the local date, not the UTC one, around midnight", () => {
    // 23:30 UTC on Wednesday is already 0:30 on Thursday.
    expect(due({ time: "00:15", days: ["thu"] }, "2026-01-14T23:30:00Z")).toBe("2026-01-14T23:15:00.000Z");
  });

  it("keeps the local time across the clock changes", () => {
    expect(due({ time: "09:00", days: ["sun"] }, "2026-03-29T10:00:00Z")).toBe("2026-03-29T07:00:00.000Z");
    expect(due({ time: "09:00", days: ["sun"] }, "2026-10-25T10:00:00Z")).toBe("2026-10-25T08:00:00.000Z");
  });

  it("gives one single instant for an hour that repeats, and one for an hour that does not exist", () => {
    const night = ["00:29", "00:31", "00:59", "01:29", "01:31", "02:30"].map((t) => due(daily("02:30"), `2026-10-25T${t}:00Z`));
    expect(new Set(night.filter((at) => at?.startsWith("2026-10-25"))).size).toBe(1);
    expect(due(daily("02:30"), "2026-03-29T03:00:00Z")).toMatch(/^2026-03-29T0[01]:30/);
  });
});

describe("quiet hours", () => {
  it("cover the night, with the start included and the end not", () => {
    const night = { from: "22:00", to: "08:00" };
    expect(["22:00", "23:59", "00:00", "07:59"].map((t) => isQuiet(t, night))).toEqual([true, true, true, true]);
    expect(["08:00", "12:00", "21:59"].map((t) => isQuiet(t, night))).toEqual([false, false, false]);
  });

  it("can fall within a day, or not exist", () => {
    expect(isQuiet("15:00", { from: "14:00", to: "16:00" })).toBe(true);
    expect(isQuiet("16:00", { from: "14:00", to: "16:00" })).toBe(false);
    expect(isQuiet("10:00", { from: "10:00", to: "10:00" })).toBe(false);
  });

  it("reads the local time of an instant", () => {
    expect(localTime(new Date("2026-07-15T22:05:00Z"), TZ)).toBe("00:05");
  });
});

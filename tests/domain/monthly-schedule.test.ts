import { describe, expect, it } from "vitest";
import { fromCron, lastDue, nextDue, toCron, type Schedule } from "../../src/domain/schedule.ts";

const TZ = "Europe/Madrid";
const first: Schedule = { time: "09:00", days: [], monthDay: 1 };
const last: Schedule = { time: "21:30", days: [], monthDay: "last" };

describe("a monthly schedule", () => {
  it("is stored as an expression and read back", () => {
    expect(toCron(first)).toBe("0 9 1 * *");
    expect(toCron(last)).toBe("30 21 L * *");
    expect(fromCron("0 9 1 * *")).toEqual(first);
    expect(fromCron("30 21 L * *")).toEqual(last);
    expect(() => fromCron("0 9 31 * *")).toThrow();
  });

  it("falls due once a month, in local time", () => {
    expect(lastDue(first, new Date("2026-01-01T07:59:00Z"), TZ)?.toISOString()).toBe("2025-12-01T08:00:00.000Z");
    expect(lastDue(first, new Date("2026-01-01T08:00:00Z"), TZ)?.toISOString()).toBe("2026-01-01T08:00:00.000Z");
    expect(nextDue(first, new Date("2026-01-01T08:00:00Z"), TZ).toISOString()).toBe("2026-02-01T08:00:00.000Z");
    expect(lastDue(last, new Date("2026-03-15T08:00:00Z"), TZ)?.toISOString()).toBe("2026-02-28T20:30:00.000Z");
    // Summer time: UTC+2.
    expect(nextDue(last, new Date("2026-06-30T19:30:00Z"), TZ).toISOString()).toBe("2026-07-31T19:30:00.000Z");
  });
});

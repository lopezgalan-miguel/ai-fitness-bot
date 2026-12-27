import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";

describe("DayMarksRepo", () => {
  it("keeps what the user said of a day, takes it back, and forgets a failed turn", () => {
    const db = openDatabase(":memory:");
    const repo = new DayMarksRepo(db, 1);
    repo.set("2026-01-15", "no_training", new Date("2026-01-15T20:00:00Z"));
    repo.set("2026-01-15", "no_training", new Date("2026-01-15T20:01:00Z"));
    repo.set("2026-01-16", "meals_closed", new Date("2026-01-16T20:00:00Z"));
    expect([...repo.dates("no_training", "2026-01-01", "2026-01-31")]).toEqual(["2026-01-15"]);
    expect([...new DayMarksRepo(db, 2).dates("no_training", "2026-01-01", "2026-01-31")]).toEqual([]);
    repo.discardSince(new Date("2026-01-16T20:00:00Z"));
    expect(repo.dates("meals_closed", "2026-01-01", "2026-01-31").size).toBe(0);
    repo.clear("2026-01-15", "no_training");
    expect(repo.dates("no_training", "2026-01-01", "2026-01-31").size).toBe(0);
  });
});

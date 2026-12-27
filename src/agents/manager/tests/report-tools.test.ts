import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { DayMarksRepo } from "../../../storage/repos/day-marks-repo.ts";
import { markDay, sendReport, type ReportToolDeps } from "../tools/reports.ts";

let deps: ReportToolDeps;
beforeEach(() => {
  deps = {
    marks: new DayMarksRepo(openDatabase(":memory:"), 1),
    timezone: "Europe/Madrid",
    logger: createLogger("error", () => {}),
    turnStartedAt: new Date("2026-01-15T21:00:00Z"),
  };
});

describe("mark_day", () => {
  it("notes that the user did not train or has no more meals to log, today unless told otherwise", () => {
    expect(markDay(deps, { noTraining: true, mealsClosed: true })).toMatchObject({ ok: true, date: "2026-01-15" });
    expect(markDay(deps, { date: "2026-01-14", noTraining: true })).toMatchObject({ ok: true });
    expect([...deps.marks.dates("no_training", "2026-01-01", "2026-01-31")]).toEqual(["2026-01-14", "2026-01-15"]);
    expect(markDay(deps, { noTraining: false })).toMatchObject({ ok: true });
    expect([...deps.marks.dates("no_training", "2026-01-01", "2026-01-31")]).toEqual(["2026-01-14"]);
    expect(deps.marks.dates("meals_closed", "2026-01-01", "2026-01-31").size).toBe(1);
  });

  it("refuses a day to come, or nothing to note", () => {
    expect(markDay(deps, { date: "2026-01-16", noTraining: true })).toMatchObject({ ok: false });
    expect(markDay(deps, {})).toMatchObject({ ok: false });
  });
});

describe("send_report", () => {
  it("gives the month so far, or the dates asked for", () => {
    expect(sendReport(deps, {})).toEqual({ ok: true, periodReport: { from: "2026-01-01", to: "2026-01-15" }, period: "del 1 al 15 de enero de 2026" });
    expect(sendReport(deps, { from: "2025-12-01", to: "2025-12-31" })).toMatchObject({ ok: true, period: "diciembre de 2025" });
  });

  it("refuses dates to come, backwards or too far apart", () => {
    for (const input of [{ from: "2026-01-10", to: "2026-01-20" }, { from: "2026-01-10", to: "2026-01-01" }, { from: "2025-01-01", to: "2026-01-01" }, { from: "2026-01-01" }]) {
      expect(sendReport(deps, input)).toMatchObject({ ok: false });
    }
  });
});

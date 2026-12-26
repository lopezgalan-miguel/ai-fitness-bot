import { describe, expect, it } from "vitest";
import { monthToDate, previousMonth, rangeName, reportRange, summarizeMeals, summarizeTraining } from "../../src/domain/period-report.ts";
import type { RoutinePlan } from "../../src/domain/training.ts";

const totals = (kcal: number) => ({ kcal, proteinG: 100, carbsG: 200, fatG: 50 });
const targets = { targetKcal: 2000, proteinG: 120, carbsG: 220, fatG: 60 };

describe("periods", () => {
  it("are the month so far, or the last full one on its first day", () => {
    expect(monthToDate("2026-01-15")).toEqual({ from: "2026-01-01", to: "2026-01-15" });
    expect(monthToDate("2026-01-01")).toEqual({ from: "2025-12-01", to: "2025-12-31" });
    expect(previousMonth("2026-03-01")).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("follow how often the report comes", () => {
    expect(reportRange({ time: "09:00", days: [], monthDay: 1 }, "2026-02-01")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(reportRange({ time: "21:00", days: [], monthDay: "last" }, "2026-01-31")).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(reportRange({ time: "09:00", days: ["mon"] }, "2026-01-19")).toEqual({ from: "2026-01-12", to: "2026-01-18" });
  });

  it("have a name", () => {
    expect(rangeName({ from: "2026-01-01", to: "2026-01-31" })).toBe("enero de 2026");
    expect(rangeName({ from: "2026-01-01", to: "2026-01-15" })).toBe("del 1 al 15 de enero de 2026");
    expect(rangeName({ from: "2025-12-29", to: "2026-01-04" })).toBe("del 29 de diciembre de 2025 al 4 de enero de 2026");
  });
});

describe("summarizeMeals", () => {
  const range = { from: "2026-01-01", to: "2026-01-05" };
  const report = summarizeMeals({
    range,
    today: "2026-01-05",
    meals: [
      { date: "2026-01-01", totals: totals(1500) },
      { date: "2026-01-01", totals: totals(600) },
      { date: "2026-01-02", totals: totals(2500) },
      { date: "2026-01-04", totals: totals(1800) },
      { date: "2026-01-05", totals: totals(300) },
    ],
    // The diet began on the 2nd.
    targetOn: (date) => (date >= "2026-01-02" ? targets : null),
    closed: new Set(["2026-01-03"]),
    tolerancePct: 10,
  });

  it("compares each day with the target of that day", () => {
    expect(report.days.map((d) => [d.date, d.meals, d.eaten?.kcal ?? null, d.targetKcal, d.deviationKcal, d.deviationPct, d.status])).toEqual([
      ["2026-01-01", 2, 2100, null, null, null, "no_target"],
      ["2026-01-02", 1, 2500, 2000, 500, 25, "over"],
      ["2026-01-03", 0, null, 2000, null, null, "closed"],
      // −200 is −10 %: on the limit, inside.
      ["2026-01-04", 1, 1800, 2000, -200, -10, "within"],
      ["2026-01-05", 1, 300, 2000, -1700, -85, "in_progress"],
    ]);
  });

  it("averages only the days with meals that are over", () => {
    // (2100 + 2500 + 1800) / 3 = 2133.3; deviation of the 2nd and the 4th: (500 − 200) / 2 = 150, 7.5 % of 2000.
    expect(report).toMatchObject({
      loggedDays: 3, missingDays: 1, comparedDays: 2, within: 1, over: 1, under: 0,
      average: { kcal: 2133.3 }, averageDeviationKcal: 150, averageDeviationPct: 7.5,
    });
  });
});

describe("summarizeTraining", () => {
  const exercise = { exercise: "Sentadilla", sets: 3, repMin: 8, repMax: 10, restSec: 90 };
  const plan = {
    progression: "p",
    days: [
      { name: "Pierna", weekday: "mon", exercises: [exercise] },
      { name: "Kárate", weekday: "wed", exercises: [], activity: { type: "Kárate", durationMin: 60, intensity: "moderate", patterns: [] } },
      { name: "Torso", weekday: "fri", exercises: [exercise] },
    ],
  } as unknown as RoutinePlan;
  const set = (reps: number, loadKg: number | null, name = "Sentadilla") => ({ exercise: name, reps, loadKg });
  const base = { today: "2026-01-31", planOn: () => plan, weightOn: () => 60, notTrained: new Set<string>() };

  // Monday 5 to Sunday 18 January 2026: 6 planned sessions.
  const report = summarizeTraining({
    ...base,
    range: { from: "2026-01-05", to: "2026-01-18" },
    sessions: [
      { date: "2026-01-05", routineDay: "Pierna", perceivedEffort: null, durationMin: 60, sets: [set(8, 50)] },
      // Friday's session, done on Saturday.
      { date: "2026-01-10", routineDay: "Torso", perceivedEffort: 9, durationMin: 30, sets: [set(8, 20, "Remo")] },
      // Told in two messages, without saying how long.
      { date: "2026-01-12", routineDay: "Pierna", perceivedEffort: null, durationMin: null, sets: [set(8, 55)] },
      { date: "2026-01-12", routineDay: "Pierna", perceivedEffort: null, durationMin: null, sets: [set(10, 55)] },
    ],
    activities: [
      { date: "2026-01-07", type: "Kárate", durationMin: 60, intensity: "moderate", routineDay: "Kárate" },
      { date: "2026-01-11", type: "Petanca", durationMin: 40, intensity: "low", routineDay: null },
    ],
    notTrained: new Set(["2026-01-14"]),
  });

  it("counts days trained and planned sessions, one moved within its week included", () => {
    expect(report.trainedDays).toBe(5);
    expect(report.planned).toEqual({
      total: 6,
      done: 4,
      missed: [
        { date: "2026-01-14", session: "Kárate", said: true },
        { date: "2026-01-16", session: "Torso", said: false },
      ],
    });
  });

  it("estimates the energy by kind, and says what it has no figure for", () => {
    // Monday 5: 3.5 × 60 × 1 h = 210. Saturday 10: 6 × 60 × 0.5 = 180.
    // Monday 12: the routine's session, 3 × (9 reps × 4 s + 90 s) = 378 s → 6 min + 5 of warm-up = 11 min; 3.5 × 60 × 11/60 = 38.5 → 39.
    // Karate: 10.3 × 60 × 1 = 618.
    expect(report.days.map((d) => [d.date, d.what, d.minutes, d.minutesEstimated, d.kcal])).toEqual([
      ["2026-01-05", "Fuerza (Pierna)", 60, false, 210],
      ["2026-01-07", "Kárate", 60, false, 618],
      ["2026-01-10", "Fuerza (Torso)", 30, false, 180],
      ["2026-01-11", "Petanca", 40, false, null],
      ["2026-01-12", "Fuerza (Pierna)", 11, true, 39],
    ]);
    expect(report).toMatchObject({ minutes: 201, kcal: 1047, withoutEstimate: ["Petanca"] });
    expect(report.kinds).toEqual([
      { name: "Fuerza", sessions: 3, minutes: 101, kcal: 429 },
      { name: "Kárate", sessions: 1, minutes: 60, kcal: 618 },
      { name: "Petanca", sessions: 1, minutes: 40, kcal: null },
    ]);
  });

  it("compares the heaviest set of the first and the last day of each exercise", () => {
    expect(report.progress).toEqual([
      { exercise: "Sentadilla", first: { date: "2026-01-05", reps: 8, loadKg: 50 }, last: { date: "2026-01-12", reps: 10, loadKg: 55 } },
    ]);
  });

  it("does not call today's session missed before the day is over", () => {
    const today = summarizeTraining({ ...base, today: "2026-01-16", range: { from: "2026-01-16", to: "2026-01-31" }, sessions: [], activities: [] });
    expect(today.planned).toBeNull();
    expect(today.kcal).toBeNull();
  });

  it("without weekdays, takes the sessions a week; without a routine there is nothing to compare", () => {
    const rotation = { progression: "p", sessionsPerWeek: 3, days: [{ name: "A", exercises: [exercise] }] } as unknown as RoutinePlan;
    const range = { from: "2026-01-05", to: "2026-01-18" };
    const sessions = [{ date: "2026-01-06", routineDay: "A", perceivedEffort: null, durationMin: 30, sets: [set(8, 50)] }];
    expect(summarizeTraining({ ...base, planOn: () => rotation, range, sessions, activities: [] }).planned).toEqual({ total: 6, done: 1, missed: [] });
    expect(summarizeTraining({ ...base, planOn: () => null, range, sessions, activities: [] }).planned).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { checkinAnswersSchema, evaluateWeightGoal, mealAverages, plannedSessions, weekRange } from "../../src/domain/checkin.ts";
import type { RoutinePlan } from "../../src/domain/training.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";

describe("weekRange", () => {
  it("is the seven full days before the check-in", () => {
    expect(weekRange("2026-01-18")).toEqual({ from: "2026-01-11", to: "2026-01-17" });
  });
});

describe("plannedSessions", () => {
  const range = { from: "2026-01-11", to: "2026-01-17" };
  const activity = { type: "Kárate", durationMin: 60, intensity: "moderate" as const };
  const plan = (weekdays: (("mon" | "wed" | "fri") | undefined)[], sessionsPerWeek?: number): RoutinePlan => ({
    days: weekdays.map((weekday, i) => ({ name: `Día ${i}`, exercises: [], activity, ...(weekday === undefined ? {} : { weekday }) })),
    progression: "p",
    ...(sessionsPerWeek === undefined ? {} : { sessionsPerWeek }),
  });

  it("counts the weekdays of the routine, unknown if it started within the week", () => {
    expect(plannedSessions(plan(["mon", "wed", "fri"]), "2026-01-01", range)).toBe(3);
    // Active from Wednesday 14: what was done before followed another routine, or none.
    expect(plannedSessions(plan(["mon", "wed", "fri"]), "2026-01-14", range)).toBeNull();
  });

  it("takes the sessions a week of a rotation, unknown if it started within the week", () => {
    expect(plannedSessions(plan([undefined, undefined], 4), "2026-01-11", range)).toBe(4);
    expect(plannedSessions(plan([undefined, undefined], 4), "2026-01-14", range)).toBeNull();
  });
});

describe("mealAverages", () => {
  it("averages by day with meals, not by the seven days", () => {
    const t = (kcal: number, proteinG: number) => ({ kcal, proteinG, carbsG: 10, fatG: 5 });
    // Monday 800 + 1200 = 2000; Tuesday 1500. Average (2000 + 1500) / 2 = 1750; protein (100 + 81) / 2 = 90.5.
    expect(
      mealAverages([
        { date: "2026-01-12", totals: t(800, 40) },
        { date: "2026-01-12", totals: t(1200, 60) },
        { date: "2026-01-13", totals: t(1500, 81) },
      ]),
    ).toEqual({ days: 2, average: { kcal: 1750, proteinG: 90.5, carbsG: 15, fatG: 7.5 } });
    expect(mealAverages([])).toBeNull();
  });
});

describe("evaluateWeightGoal", () => {
  const limits = TEST_CRITERIA.goals; // loss up to 1 % a week, gain up to 0.25 %
  const goal = { id: 7, startValue: 80, targetValue: 76, deadline: "2026-03-15" };
  const today = "2026-01-18"; // eight weeks to the deadline

  it("is on track when it comes closer at a pace within the author's range", () => {
    // 2.4 kg left of 78.4: 3.06 % in 8 weeks, 0.3827 % a week.
    expect(evaluateWeightGoal({ goal, weightKg: 78.4, previousKg: 79, today, limits })).toEqual({
      goalId: 7, status: "on_track", weeklyRatePct: 0.3827, reasons: [],
    });
  });

  it("is at risk if it has not come closer since the previous check-in", () => {
    expect(evaluateWeightGoal({ goal, weightKg: 79, previousKg: 79, today, limits })).toMatchObject({ status: "at_risk", reasons: [expect.stringMatching(/79 kg/)] });
    expect(evaluateWeightGoal({ goal, weightKg: 79.5, previousKg: 79.2, today, limits }).reasons[0]).toContain("de 79,2 kg a 79,5 kg");
    expect(evaluateWeightGoal({ goal, weightKg: 79, previousKg: null, today, limits }).status).toBe("on_track");
  });

  it("is at risk if the pace needed is over the author's maximum, or the deadline is over", () => {
    // 3 kg of 79 in 2 weeks: 1.8987 % a week, over 1 %.
    expect(evaluateWeightGoal({ goal: { ...goal, deadline: "2026-02-01" }, weightKg: 79, previousKg: 80, today, limits })).toMatchObject({
      status: "at_risk", weeklyRatePct: 1.8987, reasons: [expect.stringMatching(/1,9 % semanal; el máximo saludable es 1 %/)],
    });
    expect(evaluateWeightGoal({ goal: { ...goal, deadline: today }, weightKg: 79, previousKg: 80, today, limits })).toMatchObject({
      status: "at_risk", weeklyRatePct: null, reasons: [expect.stringMatching(/fecha límite/)],
    });
  });

  it("is achieved at the target or beyond it, losing or gaining", () => {
    expect(evaluateWeightGoal({ goal, weightKg: 75.8, previousKg: 75.5, today, limits }).status).toBe("achieved");
    const gain = { ...goal, startValue: 60, targetValue: 62 };
    expect(evaluateWeightGoal({ goal: gain, weightKg: 62, previousKg: 61, today, limits }).status).toBe("achieved");
    expect(evaluateWeightGoal({ goal: gain, weightKg: 60.5, previousKg: 61, today, limits }).status).toBe("at_risk");
  });

  it("a goal of keeping the weight is only at risk by the pace needed to go back", () => {
    const keep = { ...goal, targetValue: 80 };
    expect(evaluateWeightGoal({ goal: keep, weightKg: 80.3, previousKg: 80, today, limits }).status).toBe("on_track");
    // At the deadline it is kept if a week at a healthy pace (1 %) covers the difference: 0.8 kg of 80.8, not 2 of 82.
    expect(evaluateWeightGoal({ goal: { ...keep, deadline: today }, weightKg: 80, previousKg: 80, today, limits }).status).toBe("achieved");
    expect(evaluateWeightGoal({ goal: { ...keep, deadline: today }, weightKg: 80.8, previousKg: 80, today, limits }).status).toBe("achieved");
    expect(evaluateWeightGoal({ goal: { ...keep, deadline: today }, weightKg: 82, previousKg: 80, today, limits }).status).toBe("at_risk");
    expect(evaluateWeightGoal({ goal: { ...keep, deadline: "2026-01-25" }, weightKg: 82, previousKg: 80, today, limits }).status).toBe("at_risk");
  });
});

describe("answers", () => {
  it("take scores from 1 to 5 and a possible weight, and need something", () => {
    expect(checkinAnswersSchema.safeParse({ weightKg: 78.4, energy: 4, discomfort: "Ninguna" }).success).toBe(true);
    expect(checkinAnswersSchema.safeParse({ energy: 6 }).success).toBe(false);
    expect(checkinAnswersSchema.safeParse({ weightKg: 7 }).success).toBe(false);
    expect(checkinAnswersSchema.safeParse({}).success).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import { checkWeightGoal, managerGoalInputSchema } from "../../src/domain/goals.ts";

const limits = {
  weeklyWeightLossPct: { min: 0.25, default: 0.5, max: 1 },
  weeklyWeightGainPct: { min: 0.1, default: 0.2, max: 0.25 },
};
const today = "2026-01-01";

describe("checkWeightGoal (hand-calculated cases)", () => {
  it("accepts 80 → 76 kg in 8 weeks: 5 % over 8 weeks = 0.625 %/week ≤ 1 %", () => {
    expect(checkWeightGoal({ startKg: 80, targetKg: 76, today, deadline: "2026-02-26", limits })).toEqual({
      ok: true,
      weeklyRatePct: 0.625,
      weeklyRateKg: 0.5,
    });
  });

  it("rejects 80 → 72 kg in 8 weeks: 10 % over 8 weeks = 1.25 %/week > 1 %", () => {
    const result = checkWeightGoal({ startKg: 80, targetKg: 72, today, deadline: "2026-02-26", limits });
    // At most 80 × 1 % × 8 = 6.4 kg → 73.6 kg; 10 % at 1 %/week needs 10 weeks → 2026-03-12.
    expect(result).toMatchObject({
      ok: false,
      weeklyRatePct: 1.25,
      maxWeeklyRatePct: 1,
      closestTargetKg: 73.6,
      earliestDeadline: "2026-03-12",
    });
  });

  it("uses the gain limit when the target is above the start: 70 → 72 kg in 10 weeks = 0.29 %/week > 0.25 %", () => {
    const result = checkWeightGoal({ startKg: 70, targetKg: 72, today, deadline: "2026-03-12", limits });
    expect(result).toMatchObject({ ok: false, maxWeeklyRatePct: 0.25 });
    expect(result.weeklyRatePct).toBeCloseTo(0.2857, 4);
  });

  it("accepts a goal slower than the minimum, which is safe, and says it is below the recommended pace", () => {
    // 80 → 79 kg in 8 weeks: 1.25 % over 8 weeks = 0.156 %/week < 0.25 %
    const result = checkWeightGoal({ startKg: 80, targetKg: 79, today, deadline: "2026-02-26", limits });
    expect(result).toMatchObject({ ok: true, weeklyRatePct: 0.1563 });
    expect(result.ok && result.note).toMatch(/por debajo del ritmo mínimo recomendado \(0.25 %\)/);
  });

  it("adds no note inside the range", () => {
    const result = checkWeightGoal({ startKg: 80, targetKg: 76, today, deadline: "2026-02-26", limits });
    expect(result.ok && result.note).toBeUndefined();
  });

  it("accepts keeping the same weight", () => {
    expect(checkWeightGoal({ startKg: 70, targetKg: 70, today, deadline: "2026-03-12", limits })).toMatchObject({
      ok: true,
      weeklyRatePct: 0,
    });
  });

  it("rejects a deadline less than a week away", () => {
    const result = checkWeightGoal({ startKg: 80, targetKg: 79.5, today, deadline: "2026-01-07", limits });
    expect(result.ok).toBe(false);
  });
});

describe("managerGoalInputSchema", () => {
  it("requires a target weight and a deadline (measurable and time-bound)", () => {
    expect(managerGoalInputSchema.safeParse({ targetWeightKg: 75 }).success).toBe(false);
    expect(managerGoalInputSchema.safeParse({ deadline: "2026-06-01" }).success).toBe(false);
    expect(managerGoalInputSchema.safeParse({ targetWeightKg: 75, deadline: "2026-06-01" }).success).toBe(true);
  });

  it("rejects impossible values", () => {
    expect(managerGoalInputSchema.safeParse({ targetWeightKg: 10, deadline: "2026-06-01" }).success).toBe(false);
    expect(managerGoalInputSchema.safeParse({ targetWeightKg: 75, deadline: "junio" }).success).toBe(false);
    expect(managerGoalInputSchema.safeParse({ targetWeightKg: 75, deadline: "2026-02-30" }).success).toBe(false);
  });
});

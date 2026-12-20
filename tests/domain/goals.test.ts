import { describe, expect, it } from "vitest";
import { checkTargetWeight, checkWeightGoal, managerGoalInputSchema } from "../../src/domain/goals.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";

const limits = {
  weeklyWeightLossPct: { min: 0.25, default: 0.5, max: 1 },
  weeklyWeightGainPct: { min: 0.1, default: 0.2, max: 0.25 },
};
const today = "2026-01-01";

describe("checkTargetWeight: the target itself must be healthy, not only the pace", () => {
  const body = TEST_CRITERIA.bodyComposition;
  // 1.75 m: BMI 18.5 → 56.66 kg; BMI 25 → 76.56 kg
  const man = { sex: "M" as const, heightCm: 175 };

  it("refuses a target under the minimum BMI, and says the lowest healthy weight (rounded up)", () => {
    expect(checkTargetWeight({ ...man, startKg: 70, targetKg: 56 }, body)).toBe(
      "Un peso de 56 kg con 175 cm da un IMC de 18.3, por debajo del mínimo saludable (18.5). El objetivo más bajo posible es 56.7 kg.",
    );
    expect(checkTargetWeight({ ...man, startKg: 70, targetKg: 56.7 }, body)).toBeNull();
  });

  it("accepts losing weight towards health even if the target is still overweight", () => {
    expect(checkTargetWeight({ ...man, startKg: 110, targetKg: 95 }, body)).toBeNull();
  });

  it("refuses gaining into overweight without a body fat measurement: BMI cannot tell muscle from fat", () => {
    expect(checkTargetWeight({ ...man, startKg: 74, targetKg: 80 }, body)).toMatch(
      /IMC de 26.1.*Para ganar peso por encima de IMC 25 hace falta una medición de grasa corporal.*el objetivo más alto es 76.5 kg\./,
    );
    expect(checkTargetWeight({ ...man, startKg: 74, targetKg: 76.5 }, body)).toBeNull();
  });

  it("accepts gaining into a high BMI with a measured body fat under the obesity threshold: that weight is muscle", () => {
    expect(checkTargetWeight({ ...man, startKg: 74, targetKg: 82, bodyFatPct: 14 }, body)).toBeNull();
  });

  it("refuses gaining into a high BMI with a measured body fat of obesity", () => {
    expect(checkTargetWeight({ ...man, startKg: 74, targetKg: 82, bodyFatPct: 26 }, body)).toMatch(
      /grasa corporal del 26 %, igual o por encima del umbral de obesidad \(25 %\)/,
    );
  });

  it("without the sex, uses the stricter (lower) body fat threshold", () => {
    expect(checkTargetWeight({ heightCm: 175, startKg: 74, targetKg: 82, bodyFatPct: 26 }, body)).not.toBeNull();
  });
});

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

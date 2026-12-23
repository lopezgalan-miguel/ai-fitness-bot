import { describe, expect, it } from "vitest";
import { bodyMetrics, healthyFatRange, measurementSchema } from "../../src/domain/body.ts";

const man = { sex: "M" as const, age: 35, heightCm: 178, weightKg: 80, activityLevel: "moderate" as const };

describe("bodyMetrics", () => {
  it("gives the BMI and the energy without a tape measure", () => {
    const m = bodyMetrics(man);
    expect(m.bmi.value).toBe(25.2);
    expect(m.bmi.label).toBe("Sobrepeso");
    expect(m.bmr).toEqual({ kcal: 1743, formula: "Mifflin-St Jeor" });
    expect(m.tdee).toEqual({ kcal: 2701, factor: 1.55 });
    expect([m.fat, m.lean, m.waistHip, m.waistHeight]).toEqual([null, null, null, null]);
  });

  it("estimates the fat from the waist, and fat and lean mass add up to the weight", () => {
    const m = bodyMetrics({ ...man, waistCm: 90, hipCm: 100 });
    expect(m.fat).toMatchObject({ pct: 28.1, kg: 22.4, measured: false, label: "Alta" });
    expect(m.lean).toEqual({ pct: 71.9, kg: 57.6 });
    expect(m.waistHip).toMatchObject({ value: 0.9, label: "Riesgo aumentado", threshold: 0.9 });
    expect(m.waistHeight).toMatchObject({ value: 0.51, label: "Riesgo aumentado" });
  });

  it("adds ten points for a woman", () => {
    const m = bodyMetrics({ sex: "F", age: 34, heightCm: 168, weightKg: 62, waistCm: 72, hipCm: 98 });
    expect(m.fat).toMatchObject({ pct: 35, label: "Alta" });
    expect(m.waistHip).toMatchObject({ value: 0.73, label: "Saludable" });
    expect(m.waistHeight).toMatchObject({ value: 0.43, label: "Saludable" });
  });

  it("puts the user's own measurement before the estimate", () => {
    const m = bodyMetrics({ ...man, waistCm: 90, bodyFatPct: 18 });
    expect(m.fat).toMatchObject({ pct: 18, kg: 14.4, measured: true, label: "Saludable" });
    expect(m.lean).toEqual({ pct: 82, kg: 65.6 });
  });

  it("classifies before rounding: a ratio just under the threshold is healthy", () => {
    expect(bodyMetrics({ ...man, waistCm: 88.9 }).waistHeight).toMatchObject({ value: 0.5, label: "Saludable" });
    expect(bodyMetrics({ ...man, waistCm: 107 }).waistHeight).toMatchObject({ value: 0.6, label: "Riesgo alto" });
  });
});

describe("healthyFatRange", () => {
  it("depends on the sex and the age", () => {
    expect(healthyFatRange("M", 39)).toEqual({ min: 8, max: 20 });
    expect(healthyFatRange("F", 40)).toEqual({ min: 23, max: 34 });
    expect(healthyFatRange("M", 60)).toEqual({ min: 13, max: 25 });
    expect(healthyFatRange("F", 18)).toEqual({ min: 21, max: 33 });
  });
});

describe("measurementSchema", () => {
  it("takes centimetres within reason, and at least one measure", () => {
    expect(measurementSchema.safeParse({ waistCm: 88.5 }).success).toBe(true);
    for (const bad of [{}, { waistCm: 0.88 }, { waistCm: 880 }, { hipCm: 20 }, { bodyFatPct: 90 }, { neckCm: 40 }]) {
      expect(measurementSchema.safeParse(bad).success).toBe(false);
    }
  });
});

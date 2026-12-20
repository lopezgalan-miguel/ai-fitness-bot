import { describe, expect, it } from "vitest";
import type { Criteria } from "../../src/domain/criteria.ts";
import { ageOn, calculateRequirements } from "../../src/domain/nutrition.ts";

const nutrition: Criteria["nutrition"] = {
  deficitPct: 20,
  surplusPct: 10,
  proteinGPerKg: 2,
  fatPctOfKcal: 25,
  kcalTolerancePct: 5,
  macroTolerancePct: 10,
};

// Fictitious profiles. Every expected number is worked out by hand.
const woman = {
  sex: "F" as const,
  birthDate: "1992-04-10",
  heightCm: 168,
  weightKg: 61,
  activityLevel: "moderate" as const,
};
const man = { sex: "M" as const, birthDate: "1990-06-01", heightCm: 175, weightKg: 90, activityLevel: "sedentary" as const };

describe("ageOn", () => {
  it("counts whole years, before and after the birthday", () => {
    expect(ageOn("1992-04-10", "2026-01-15")).toBe(33);
    expect(ageOn("1992-04-10", "2026-04-10")).toBe(34);
    expect(ageOn("1992-04-10", "2026-04-09")).toBe(33);
  });
});

describe("calculateRequirements", () => {
  it("woman, BMI 21.6 → Harris-Benedict; maintenance", () => {
    // BMR = 655.1 + 9.563·61 + 1.85·168 − 4.676·33 = 1394.935; TDEE = ×1.55 = 2162.149
    // protein 2·61 = 122 g (488 kcal); fat 25 % → 540.537 kcal = 60.06 g; carbs (2162.149 − 488 − 540.537)/4 = 283.40 g
    const result = calculateRequirements({ profile: woman, energy: "maintenance", criteria: nutrition, today: "2026-01-15" });
    expect(result).toEqual({
      ok: true,
      age: 33,
      bmr: 1395,
      bmrFormula: "Harris-Benedict",
      activityFactor: 1.55,
      tdee: 2162,
      targetKcal: 2162,
      proteinG: 122,
      fatG: 60,
      carbsG: 283,
    });
  });

  it("woman in deficit: target = 2162.149 × 0.8 = 1729.72 → fat 48.05 g, carbs 202.32 g", () => {
    const result = calculateRequirements({ profile: woman, energy: "deficit", criteria: nutrition, today: "2026-01-15" });
    expect(result).toMatchObject({ ok: true, targetKcal: 1730, proteinG: 122, fatG: 48, carbsG: 202 });
  });

  it("man, BMI 29.4 → Mifflin-St Jeor; surplus", () => {
    // BMR = 900 + 1093.75 − 175 + 5 = 1823.75; TDEE ×1.2 = 2188.5; +10 % = 2407.35
    // protein 180 g (720 kcal); fat 601.84 kcal = 66.87 g; carbs (2407.35 − 720 − 601.84)/4 = 271.38 g
    const result = calculateRequirements({ profile: man, energy: "surplus", criteria: nutrition, today: "2026-01-15" });
    expect(result).toEqual({
      ok: true,
      age: 35,
      bmr: 1824,
      bmrFormula: "Mifflin-St Jeor",
      activityFactor: 1.2,
      tdee: 2189,
      targetKcal: 2407,
      proteinG: 180,
      fatG: 67,
      carbsG: 271,
    });
  });

  it("names the profile fields it still needs", () => {
    const result = calculateRequirements({
      profile: { sex: "F", weightKg: 61 },
      energy: "maintenance",
      criteria: nutrition,
      today: "2026-01-15",
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/birthDate.*heightCm.*activityLevel/) });
  });

  it("asks for the phase type when the active phase has none", () => {
    const result = calculateRequirements({ profile: woman, energy: undefined, criteria: nutrition, today: "2026-01-15" });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/tipo de la fase/) });
  });

  it("rejects criteria that leave no room for carbohydrates", () => {
    const result = calculateRequirements({
      profile: woman,
      energy: "deficit",
      criteria: { ...nutrition, proteinGPerKg: 4, fatPctOfKcal: 60 },
      today: "2026-01-15",
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/hidratos/) });
  });
});

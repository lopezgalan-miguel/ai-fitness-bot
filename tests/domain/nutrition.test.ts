import { describe, expect, it } from "vitest";
import { ageOn, calculateRequirements } from "../../src/domain/nutrition.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";

// Ranges from the fictitious test criteria; every default equals the old fixed value.
const nutrition = TEST_CRITERIA.nutrition;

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
      settings: { energyPct: null, proteinGPerKg: 2, fatPctOfCalories: 25 },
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
      settings: { energyPct: 10, proteinGPerKg: 2, fatPctOfCalories: 25 },
    });
  });

  it("uses the values chosen for this user inside the ranges instead of the defaults", () => {
    // 2162.149 × 0.85 = 1837.83; protein 2.2·61 = 134.2 g (536.8 kcal); fat 30 % = 551.35 kcal = 61.26 g;
    // carbs (1837.83 − 536.8 − 551.35)/4 = 187.42 g
    const result = calculateRequirements({
      profile: woman,
      energy: "deficit",
      criteria: nutrition,
      settings: { energyPct: 15, proteinGPerKg: 2.2, fatPctOfCalories: 30 },
      today: "2026-01-15",
    });
    expect(result).toMatchObject({
      ok: true,
      targetKcal: 1838,
      proteinG: 134,
      fatG: 61,
      carbsG: 187,
      settings: { energyPct: 15, proteinGPerKg: 2.2, fatPctOfCalories: 30 },
    });
  });

  it("refuses any value outside the healthy range: no requirements, no diet", () => {
    const tooDeep = calculateRequirements({
      profile: woman,
      energy: "deficit",
      criteria: nutrition,
      settings: { energyPct: 30 },
      today: "2026-01-15",
    });
    expect(tooDeep).toEqual({ ok: false, error: "Déficit calórico: 30 % está fuera del rango saludable (10–25 %)." });
    const both = calculateRequirements({
      profile: woman,
      energy: "maintenance",
      criteria: nutrition,
      settings: { proteinGPerKg: 3, fatPctOfCalories: 15 },
      today: "2026-01-15",
    });
    expect(both.ok).toBe(false);
    expect(both.ok ? "" : both.error).toMatch(/Proteína: 3 g\/kg.*Grasa: 15 %/s);
  });

  it("never takes more than the maximum daily deficit in kcal off the TDEE, and says the deepest % allowed", () => {
    // man: TDEE 2188.5; 25 % = 547.1 kcal > 500 → at most 500/2188.5 = 22.8 %
    const result = calculateRequirements({
      profile: man,
      energy: "deficit",
      criteria: nutrition,
      settings: { energyPct: 25 },
      today: "2026-01-15",
    });
    expect(result).toEqual({
      ok: false,
      error:
        "Déficit de 547 kcal al día: supera el máximo saludable de 500 kcal. Con este gasto diario (2189 kcal), " +
        "el déficit puede ser como mucho del 22.8 %.",
    });
    const within = calculateRequirements({ profile: man, energy: "deficit", criteria: nutrition, settings: { energyPct: 22.8 }, today: "2026-01-15" });
    expect(within).toMatchObject({ ok: true, tdee: 2189, targetKcal: 1690 });
  });

  it("checks the surplus against its own range", () => {
    const result = calculateRequirements({
      profile: man,
      energy: "surplus",
      criteria: nutrition,
      settings: { energyPct: 20 },
      today: "2026-01-15",
    });
    expect(result).toEqual({ ok: false, error: "Superávit calórico: 20 % está fuera del rango saludable (5–15 %)." });
  });

  it("rejects a deficit or surplus in a maintenance phase", () => {
    const result = calculateRequirements({
      profile: woman,
      energy: "maintenance",
      criteria: nutrition,
      settings: { energyPct: 10 },
      today: "2026-01-15",
    });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/mantenimiento/) });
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
      criteria: {
        ...nutrition,
        proteinGPerKg: { min: 1, default: 4, max: 4 },
        fatPctOfCalories: { min: 20, default: 60, max: 60 },
      },
      today: "2026-01-15",
    });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/hidratos/) });
  });
});

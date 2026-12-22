import { describe, expect, it } from "vitest";
import { dayProgress, mealTotals, type MealItem } from "../../src/domain/meals.ts";

// Fictitious values, round on purpose: the arithmetic is checked by hand in each comment.
const rice: MealItem = { food: "own:1", name: "Arroz cocido", grams: 150, per100g: { kcal: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2 }, estimated: false };
const chicken: MealItem = { food: "own:2", name: "Pollo cocinado", grams: 120, per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 }, estimated: false };

describe("mealTotals", () => {
  it("multiplies each food by its grams and adds them, rounded to 0.1", () => {
    // kcal: 130 × 1.5 + 165 × 1.2 = 195 + 198 = 393
    // protein: 2.4 × 1.5 + 31 × 1.2 = 3.6 + 37.2 = 40.8
    // carbs: 28.6 × 1.5 = 42.9; fat: 0.2 × 1.5 + 3.6 × 1.2 = 0.3 + 4.32 = 4.62 → 4.6
    expect(mealTotals([rice, chicken])).toEqual({ kcal: 393, proteinG: 40.8, carbsG: 42.9, fatG: 4.6 });
  });

  it("gives zero for a meal without foods", () => {
    expect(mealTotals([])).toEqual({ kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 });
  });
});

describe("dayProgress", () => {
  const breakfast = { kcal: 450.25, proteinG: 20.2, carbsG: 60, fatG: 12 };
  const lunch = { kcal: 393, proteinG: 40.8, carbsG: 42.9, fatG: 4.6 };

  it("adds the day's meals and what is left to the target; a negative remainder is an excess", () => {
    // eaten: 450.25 + 393 = 843.25 → 843.3; protein 20.2 + 40.8 = 61
    // left: 2000 − 843.25 = 1156.75 → 1156.8; protein 120 − 61 = 59; carbs 250 − 102.9 = 147.1; fat 10 − 16.6 = −6.6
    expect(dayProgress([breakfast, lunch], { targetKcal: 2000, proteinG: 120, carbsG: 250, fatG: 10 })).toEqual({
      eaten: { kcal: 843.3, proteinG: 61, carbsG: 102.9, fatG: 16.6 },
      target: { kcal: 2000, proteinG: 120, carbsG: 250, fatG: 10 },
      remaining: { kcal: 1156.8, proteinG: 59, carbsG: 147.1, fatG: -6.6 },
    });
  });

  it("without an active diet there is no target and nothing left to compute", () => {
    expect(dayProgress([lunch], null)).toEqual({ eaten: lunch, target: null, remaining: null });
  });
});

import { describe, expect, it } from "vitest";
import { dishOutcome, summarizeVisionBench, type DishOutcome } from "../../src/domain/vision-bench.ts";

const meal = (realGrams: number, estimatedGrams: number, realKcal: number, estimatedKcal: number, unresolved = 0): DishOutcome => ({
  kind: "meal",
  realGrams,
  estimatedGrams,
  realKcal,
  estimatedKcal,
  unresolvedItems: unresolved,
});

describe("summarizeVisionBench", () => {
  it("averages the absolute and relative errors in grams and kcal, and the bias, over the dishes read as meals", () => {
    // Grams: errors +50 (+20 %) and −30 (−10 %). Kcal: +100 (+25 %) and −60 (−15 %).
    const summary = summarizeVisionBench([meal(250, 300, 400, 500), meal(300, 270, 400, 340)]);
    expect(summary).toEqual({
      dishes: 2,
      readAsMeal: 2,
      unresolvedItems: 0,
      grams: { meanAbsError: 40, meanAbsPercent: 15, bias: 10 },
      kcal: { meanAbsError: 80, meanAbsPercent: 20, bias: 20 },
    });
  });

  it("leaves out of the errors the dishes the model did not read as a meal, but counts them", () => {
    const summary = summarizeVisionBench([meal(200, 220, 300, 330, 1), { kind: "other" }, { kind: "label" }]);
    expect(summary).toMatchObject({ dishes: 3, readAsMeal: 1, unresolvedItems: 1, grams: { meanAbsError: 20, meanAbsPercent: 10, bias: 20 } });
  });

  it("gives no errors without any dish read as a meal", () => {
    expect(summarizeVisionBench([{ kind: "other" }])).toEqual({ dishes: 1, readAsMeal: 0, unresolvedItems: 0, grams: null, kcal: null });
  });
});

describe("dishOutcome", () => {
  it("adds up grams and kcal of the weighed foods and of the estimate, counting unknown foods as 0 kcal", () => {
    // Real: 180 g × 130 kcal/100 g = 234 and 120 g × 165 = 198 → 300 g, 432 kcal.
    // Estimate: 200 g × 130 = 260, 100 g unknown → 300 g, 260 kcal.
    expect(
      dishOutcome(
        [
          { grams: 180, kcalPer100g: 130 },
          { grams: 120, kcalPer100g: 165 },
        ],
        [
          { grams: 200, kcalPer100g: 130 },
          { grams: 100, kcalPer100g: null },
        ],
      ),
    ).toEqual({ kind: "meal", realGrams: 300, estimatedGrams: 300, realKcal: 432, estimatedKcal: 260, unresolvedItems: 1 });
  });
});

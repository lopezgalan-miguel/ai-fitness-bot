import { describe, expect, it } from "vitest";
import {
  approxUnits,
  buildShoppingList,
  dailyTotals,
  DAYS,
  dietPlanSchema,
  estimateCost,
  evaluatePlan,
  findAlternatives,
  type DietPlan,
} from "../../src/domain/diet.ts";
import type { Food } from "../../src/domain/foods.ts";

const food = (ref: string, name: string, per100g: Food["per100g"], extra: Partial<Food> = {}): Food => ({
  ref: ref as Food["ref"],
  source: "own",
  name,
  aliases: [],
  per100g,
  pricePerKg: null,
  exchangeGroup: null,
  foodGroup: null,
  foodFamily: null,
  shopSection: null,
  rawFood: null,
  openPricesCategory: null,
  origin: "seed",
  barcode: null,
  quantityG: null,
  sourceName: null,
  sourceUrl: null,
  unitWeightG: null,
  ...extra,
});

const rawRice = food("own:1", "Arroz blanco", { kcal: 350, proteinG: 7, carbsG: 78, fatG: 1 }, { shopSection: "Despensa", pricePerKg: 1.5 });
const cookedRice = food("own:2", "Arroz cocido", { kcal: 140, proteinG: 2.8, carbsG: 31.2, fatG: 0.4 }, {
  rawFood: { name: "Arroz blanco", cookedYield: 2.5 },
});
const chicken = food("own:3", "Pechuga de pollo", { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 }, {
  shopSection: "Carnicería",
  pricePerKg: 7,
  exchangeGroup: "carnes magras",
});
const oil = food("own:4", "Aceite de oliva", { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 }, { shopSection: "Despensa" });
const foods = new Map([rawRice, cookedRice, chicken, oil].map((f) => [f.ref, f]));

const week = (items: { food: string; grams: number }[]): DietPlan => ({
  days: DAYS.map((day) => ({ day, meals: [{ name: "Comida", items }] })),
});
// One day: rice 200 g (700 kcal, 14 P, 156 C, 2 F) + chicken 300 g (495, 93, 0, 10.8) + oil 30 g (270, 0, 0, 30)
// = 1465 kcal, 107 g protein, 156 g carbs, 42.8 g fat.
const plan = week([
  { food: "own:1", grams: 200 },
  { food: "own:3", grams: 300 },
  { food: "own:4", grams: 30 },
]);
const tolerances = { kcalTolerancePct: 5, macroTolerancePct: 10 };

describe("dietPlanSchema", () => {
  it("needs the seven days, each once", () => {
    expect(dietPlanSchema.safeParse(plan).success).toBe(true);
    expect(dietPlanSchema.safeParse({ days: plan.days.slice(0, 6) }).success).toBe(false);
    expect(dietPlanSchema.safeParse({ days: [...plan.days.slice(0, 6), plan.days[0]] }).success).toBe(false);
  });
});

describe("dailyTotals", () => {
  it("adds up each day from the food data, rounded to 0.1, and names the unknown foods", () => {
    const withUnknown: DietPlan = { days: plan.days.map((d, i) => (i === 0 ? { ...d, meals: [...d.meals, { name: "Cena", items: [{ food: "own:99", grams: 50 }] }] } : d)) };
    const result = dailyTotals(withUnknown, foods);
    expect(result.days).toHaveLength(7);
    expect(result.days[0]).toEqual({ day: "mon", totals: { kcal: 1465, proteinG: 107, carbsG: 156, fatG: 42.8 } });
    expect(result.unknownFoods).toEqual(["own:99"]);
  });
});

describe("evaluatePlan", () => {
  it("adds up each day and compares it with the target within tolerance", () => {
    const targets = { targetKcal: 1500, proteinG: 110, carbsG: 160, fatG: 45 };
    const result = evaluatePlan(plan, foods, targets, tolerances);
    expect(result.unknownFoods).toEqual([]);
    expect(result.withinTolerance).toBe(true);
    expect(result.days[0]).toEqual({
      day: "mon",
      totals: { kcal: 1465, proteinG: 107, carbsG: 156, fatG: 42.8 },
      // (1465 − 1500)/1500 = −2.33 %; (107 − 110)/110 = −2.73 %; (156 − 160)/160 = −2.5 %; (42.8 − 45)/45 = −4.89 %
      deviationPct: { kcal: -2.3, proteinG: -2.7, carbsG: -2.5, fatG: -4.9 },
      withinTolerance: true,
    });
  });

  it("flags days outside tolerance: 1465 kcal against 1600 is −8.4 %, beyond 5 %", () => {
    const result = evaluatePlan(plan, foods, { targetKcal: 1600, proteinG: 110, carbsG: 160, fatG: 45 }, tolerances);
    expect(result.withinTolerance).toBe(false);
    expect(result.days[0]).toMatchObject({ deviationPct: { kcal: -8.4 }, withinTolerance: false });
  });

  it("lists foods it does not know instead of guessing", () => {
    const result = evaluatePlan(week([{ food: "usda:999", grams: 100 }]), foods, { targetKcal: 1500, proteinG: 110, carbsG: 160, fatG: 45 }, tolerances);
    expect(result.unknownFoods).toEqual(["usda:999"]);
    expect(result.withinTolerance).toBe(false);
  });
});

describe("buildShoppingList and estimateCost", () => {
  // Cooked rice 250 g × 7 = 1750 g cooked → 1750 / 2.5 = 700 g raw rice; chicken 300 × 7 = 2100 g; oil 30 × 7 = 210 g.
  const cookedPlan = week([
    { food: "own:2", grams: 250 },
    { food: "own:3", grams: 300 },
    { food: "own:4", grams: 30 },
  ]);
  const rawFoodOf = (name: string) => (name === "Arroz blanco" ? rawRice : null);

  it("adds up the week, buys cooked foods raw and groups by shop section", () => {
    expect(buildShoppingList(cookedPlan, foods, rawFoodOf)).toEqual([
      { section: "Carnicería", items: [{ ref: "own:3", name: "Pechuga de pollo", grams: 2100 }] },
      {
        section: "Despensa",
        items: [
          { ref: "own:4", name: "Aceite de oliva", grams: 210 },
          { ref: "own:1", name: "Arroz blanco", grams: 700 },
        ],
      },
    ]);
  });

  it("costs what has a price and names what does not: 0.7 kg × 1.5 + 2.1 kg × 7 = 15.75 €", () => {
    const list = buildShoppingList(cookedPlan, foods, rawFoodOf);
    const prices = new Map<string, number | null>([["own:1", 1.5], ["own:3", 7], ["own:4", null]]);
    expect(estimateCost(list, prices)).toEqual({ totalEur: 15.75, partial: true, unpriced: ["Aceite de oliva"] });
  });
});

describe("units of a food sold by the piece", () => {
  const egg = food("usda:171287", "Huevo entero crudo", { kcal: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5 }, { unitWeightG: 50 });

  it("shows the grams of a meal as whole pieces, roughly, and nothing when it is less than one or unknown", () => {
    expect(approxUnits(100, 50)).toBe(2);
    expect(approxUnits(120, 44)).toBe(3);
    expect(approxUnits(110, 50)).toBe(2);
    expect(approxUnits(30, 250)).toBeNull();
    expect(approxUnits(100, null)).toBeNull();
  });

  it("buys whole pieces: the week's grams over the weight of one, rounded up", () => {
    // 2 eggs (110 g) a day: 770 g a week → 15.4 → 16 eggs.
    const list = buildShoppingList(week([{ food: "usda:171287", grams: 110 }]), new Map([[egg.ref, egg]]), () => null);
    expect(list).toEqual([{ section: "Otros", items: [{ ref: "usda:171287", name: "Huevo entero crudo", grams: 770, units: 16 }] }]);
  });
});

describe("findAlternatives", () => {
  const turkey = food("own:5", "Pechuga de pavo", { kcal: 110, proteinG: 24, carbsG: 0, fatG: 1.5 }, { exchangeGroup: "carnes magras" });
  const pork = food("own:6", "Lomo de cerdo", { kcal: 150, proteinG: 22, carbsG: 0, fatG: 7 }, { exchangeGroup: "carnes magras" });

  it("matches the calories of the original and reports each macro's deviation", () => {
    // 300 g chicken = 495 kcal, 93 P, 10.8 F. Turkey: 495 / 1.1 = 450 g → 108 P (+16.1 %), 6.75 F (−37.5 %).
    // Pork: 495 / 1.5 = 330 g → 72.6 P (−21.9 %), 23.1 F (+113.9 %).
    const result = findAlternatives({ original: chicken, grams: 300, candidates: [chicken, turkey, pork], exclusions: [], macroTolerancePct: 20 });
    expect(result).toEqual([
      { ref: "own:5", name: "Pechuga de pavo", grams: 450, deviationPct: { proteinG: 16.1, carbsG: 0, fatG: -37.5 }, withinTolerance: false },
      { ref: "own:6", name: "Lomo de cerdo", grams: 330, deviationPct: { proteinG: -21.9, carbsG: 0, fatG: 113.9 }, withinTolerance: false },
    ]);
  });

  it("leaves out foods the user excludes", () => {
    const result = findAlternatives({ original: chicken, grams: 300, candidates: [turkey, pork], exclusions: ["cerdo"], macroTolerancePct: 20 });
    expect(result.map((a) => a.name)).toEqual(["Pechuga de pavo"]);
  });
});

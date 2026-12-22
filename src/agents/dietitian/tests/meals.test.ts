import { describe, expect, it } from "vitest";
import { savePlan } from "../tools/index.ts";
import { getMeals, logMeal } from "../tools/meals.ts";
import { dietFixture, mixRef, TODAY, weekOf } from "./fixtures.ts";

// "Mezcla de prueba" (own:1): 216.2 kcal, 12.2 g protein, 28.3 g carbs and 6 g fat per 100 g.
// The fixture's maintenance targets: 2162 kcal, 122 g protein, 283 g carbs, 60 g fat.
describe("log_meal", () => {
  it("counts the meal with the food data and keeps it pending, with the day before and after it", async () => {
    const { deps } = dietFixture();
    const diet = await savePlan(deps, { plan: weekOf(1000), reason: "Primera dieta" });
    deps.plans.activate(diet.ok ? diet.planId : -1);
    const result = logMeal(deps, { description: "Mezcla en el almuerzo", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "medium" });
    // 250 g: 216.2 × 2.5 = 540.5 kcal; 12.2 × 2.5 = 30.5 g; 28.3 × 2.5 = 70.75 → 70.8 g; 6 × 2.5 = 15 g
    expect(result).toMatchObject({
      ok: true,
      meal: { status: "pending", totals: { kcal: 540.5, proteinG: 30.5, carbsG: 70.8, fatG: 15 }, origin: "photo", confidence: "medium" },
      day: { eaten: { kcal: 0 }, remaining: { kcal: 2162 } },
      // 2162 − 540.5 = 1621.5
      dayIfConfirmed: { eaten: { kcal: 540.5 }, remaining: { kcal: 1621.5 } },
    });
    expect(deps.meals.latestPending()?.items[0]).toMatchObject({ food: mixRef, name: "Mezcla de prueba", grams: 250, estimated: false });
  });

  it("corrects the pending meal it is given instead of logging another", () => {
    const { deps } = dietFixture();
    const first = logMeal(deps, { description: "Mezcla", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "low" });
    const id = first.ok ? first.meal.id : -1;
    const fixed = logMeal(deps, { mealId: id, description: "Mezcla", items: [{ food: mixRef, grams: 100 }], origin: "photo", confidence: "high" });
    expect(fixed).toMatchObject({ ok: true, meal: { id, totals: { kcal: 216.2 } } });
    deps.meals.confirm(id);
    expect(logMeal(deps, { mealId: id, description: "Mezcla", items: [{ food: mixRef, grams: 50 }], origin: "text" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/pendiente/),
    });
  });

  it("keeps the time the meal was eaten when a correction does not give one", () => {
    let clock = TODAY;
    const { deps } = dietFixture();
    const timed = { ...deps, now: () => clock };
    const first = logMeal(timed, { description: "Mezcla", items: [{ food: mixRef, grams: 250 }], origin: "photo", eatenAt: "2026-01-15T08:30:00Z" });
    const id = first.ok ? first.meal.id : -1;
    clock = new Date(TODAY.getTime() + 2 * 3600_000);
    logMeal(timed, { mealId: id, description: "Mezcla", items: [{ food: mixRef, grams: 100 }], origin: "photo" });
    expect(deps.meals.get(id)?.eatenAt).toBe("2026-01-15T08:30:00.000Z");
  });

  it("refuses a food it does not know, impossible grams and a meal in the future", () => {
    const { deps } = dietFixture();
    const base = { description: "Algo", origin: "text" };
    expect(logMeal(deps, { ...base, items: [{ food: "own:999", grams: 100 }] })).toMatchObject({ ok: false, error: expect.stringMatching(/own:999/) });
    expect(logMeal(deps, { ...base, items: [{ food: mixRef, grams: 0 }] })).toMatchObject({ ok: false });
    const tomorrow = new Date(TODAY.getTime() + 86_400_000).toISOString();
    expect(logMeal(deps, { ...base, eatenAt: tomorrow, items: [{ food: mixRef, grams: 100 }] })).toMatchObject({ ok: false });
    expect(deps.meals.latestPending()).toBeNull();
  });
});

describe("get_meals", () => {
  it("gives today's confirmed meals with their totals against the active diet, and the pending one apart", () => {
    const { deps } = dietFixture();
    const logged = logMeal(deps, { description: "Desayuno", items: [{ food: mixRef, grams: 100 }], origin: "text" });
    deps.meals.confirm(logged.ok ? logged.meal.id : -1);
    logMeal(deps, { description: "Almuerzo", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "medium" });
    const result = getMeals(deps, {});
    expect(result).toMatchObject({
      ok: true,
      days: [{ date: "2026-01-15", meals: [{ description: "Desayuno" }], totals: { kcal: 216.2 } }],
      pending: { description: "Almuerzo" },
    });
  });

  it("refuses a range longer than a month", () => {
    const { deps } = dietFixture();
    expect(getMeals(deps, { from: "2026-01-01", to: "2026-03-01" })).toMatchObject({ ok: false });
  });
});

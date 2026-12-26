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
    const result = logMeal(deps, { mealType: "lunch", description: "Mezcla en el almuerzo", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "medium" });
    // 250 g: 216.2 × 2.5 = 540.5 kcal; 12.2 × 2.5 = 30.5 g; 28.3 × 2.5 = 70.75 → 70.8 g; 6 × 2.5 = 15 g
    expect(result).toMatchObject({
      ok: true,
      meal: { status: "pending", totals: { kcal: 540.5, proteinG: 30.5, carbsG: 70.8, fatG: 15 }, origin: "photo", confidence: "medium" },
      day: { eaten: { kcal: 0 }, remaining: { kcal: 2162 } },
      // 2162 − 540.5 = 1621.5
      dayIfConfirmed: { eaten: { kcal: 540.5 }, remaining: { kcal: 1621.5 } },
    });
    expect(deps.meals.listPending()[0]?.items[0]).toMatchObject({ food: mixRef, name: "Mezcla de prueba", grams: 250, estimated: false });
  });

  it("corrects the pending meal it is given instead of logging another", () => {
    const { deps } = dietFixture();
    const first = logMeal(deps, { mealType: "lunch", description: "Mezcla", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "low" });
    const id = first.ok ? first.meal.id : -1;
    const fixed = logMeal(deps, { mealType: "lunch", mealId: id, description: "Mezcla", items: [{ food: mixRef, grams: 100 }], origin: "photo", confidence: "high" });
    expect(fixed).toMatchObject({ ok: true, meal: { id, totals: { kcal: 216.2 } } });
    expect(deps.meals.listPending()).toHaveLength(1);
    expect(logMeal(deps, { mealId: 999, mealType: "lunch", description: "Mezcla", items: [{ food: mixRef, grams: 50 }], origin: "text" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/999/),
    });
  });

  it("keeps the time the meal was eaten when a correction does not give one", () => {
    let clock = TODAY;
    const { deps } = dietFixture();
    const timed = { ...deps, now: () => clock };
    const first = logMeal(timed, { mealType: "lunch", description: "Mezcla", items: [{ food: mixRef, grams: 250 }], origin: "photo", time: "09:30" });
    const id = first.ok ? first.meal.id : -1;
    clock = new Date(TODAY.getTime() + 2 * 3600_000);
    logMeal(timed, { mealType: "lunch", mealId: id, description: "Mezcla", items: [{ food: mixRef, grams: 100 }], origin: "photo" });
    expect(deps.meals.get(id)?.eatenAt).toBe("2026-01-15T08:30:00.000Z");
  });

  it("refuses a food it does not know, impossible grams and a meal in the future", () => {
    const { deps } = dietFixture();
    const base = { mealType: "lunch", description: "Algo", origin: "text" };
    expect(logMeal(deps, { ...base, items: [{ food: "own:999", grams: 100 }] })).toMatchObject({ ok: false, error: expect.stringMatching(/own:999/) });
    expect(logMeal(deps, { ...base, items: [{ food: mixRef, grams: 0 }] })).toMatchObject({ ok: false });
    expect(logMeal(deps, { ...base, time: "14:00", items: [{ food: mixRef, grams: 100 }] })).toMatchObject({ ok: false });
    expect(logMeal(deps, { ...base, date: "2026-01-16", items: [{ food: mixRef, grams: 100 }] })).toMatchObject({ ok: false });
    expect(deps.meals.listPending()).toEqual([]);
  });
});

describe("log_meal: which meal and which day", () => {
  const items = [{ food: mixRef, grams: 100 }];
  /** The fixture with a clock the test can move. TODAY is Thursday 15 January 2026, 11:00 in Madrid. */
  function timedFixture() {
    const { deps } = dietFixture();
    const clock = { now: TODAY };
    return { deps: { ...deps, now: () => clock.now }, clock };
  }
  const idOf = (result: ReturnType<typeof logMeal>) => (result.ok ? result.meal.id : -1);

  it("asks which meal it is", () => {
    const { deps } = dietFixture();
    expect(logMeal(deps, { description: "Algo", items, origin: "text" })).toMatchObject({ ok: false, error: expect.stringMatching(/mealType/) });
  });

  it("is of today unless a day is given, and says so in words", () => {
    const { deps } = dietFixture();
    expect(logMeal(deps, { mealType: "breakfast", description: "Avena", items, origin: "text" })).toMatchObject({
      ok: true,
      meal: { type: "breakfast", date: "2026-01-15", label: "Desayuno de hoy, jueves 15" },
    });
    expect(logMeal(deps, { mealType: "dinner", date: "2026-01-14", description: "Avena", items, origin: "text" })).toMatchObject({
      ok: true,
      meal: { date: "2026-01-14", label: "Cena de ayer, miércoles 14" },
    });
  });

  it("does not let today's breakfast take the place of yesterday's pending lunch", () => {
    const { deps, clock } = timedFixture();
    const lunch = idOf(logMeal(deps, { mealType: "lunch", description: "Lentejas", items, origin: "text" }));
    clock.now = new Date("2026-01-16T07:00:00Z");
    expect(logMeal(deps, { mealId: lunch, mealType: "breakfast", description: "Avena", items, origin: "text" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Comida de ayer, jueves 15[\s\S]*sin mealId/),
    });
    expect(deps.meals.get(lunch)).toMatchObject({ description: "Lentejas", type: "lunch" });
  });

  it("does not take today's lunch for a correction of yesterday's when no day is given", () => {
    const { deps, clock } = timedFixture();
    const lunch = idOf(logMeal(deps, { mealType: "lunch", description: "Lentejas", items, origin: "text" }));
    clock.now = new Date("2026-01-16T13:00:00Z");
    expect(logMeal(deps, { mealId: lunch, mealType: "lunch", description: "Arroz", items, origin: "text" })).toMatchObject({ ok: false });
    expect(logMeal(deps, { mealId: lunch, mealType: "lunch", date: "2026-01-15", description: "Arroz", items, origin: "text" })).toMatchObject({ ok: true });
  });

  it("moves a meal to another day or type when the user asks for it, without telling its foods again", () => {
    const { deps } = dietFixture();
    const id = idOf(logMeal(deps, { mealType: "lunch", date: "2026-01-14", description: "Avena", items, origin: "text" }));
    expect(logMeal(deps, { mealId: id, mealType: "breakfast", date: "2026-01-15", changeSlot: true })).toMatchObject({
      ok: true,
      meal: { id, label: "Desayuno de hoy, jueves 15", description: "Avena", totals: { kcal: 216.2 } },
    });
  });

  it("needs the foods of a new meal", () => {
    const { deps } = dietFixture();
    expect(logMeal(deps, { mealType: "lunch" })).toMatchObject({ ok: false, error: expect.stringMatching(/items/) });
  });

  it("takes as many extra meals a day as the user eats", () => {
    const { deps } = dietFixture();
    for (const type of ["breakfast", "mid_morning", "lunch", "snack", "dinner", "extra", "extra", "extra"]) {
      const logged = logMeal(deps, { mealType: type, description: type, items, origin: "text" });
      deps.meals.confirm(idOf(logged));
    }
    const result = getMeals(deps, {});
    expect(result.ok && result.days[0]?.meals.map((m) => m.type)).toHaveLength(8);
    // 8 × 216.2 = 1729.6
    expect(result).toMatchObject({ days: [{ totals: { kcal: 1729.6 } }] });
  });

  it("corrects a confirmed meal with a pending copy: the original counts until the user says yes", () => {
    const { deps } = dietFixture();
    const id = idOf(logMeal(deps, { mealType: "lunch", description: "Mezcla", items, origin: "text" }));
    deps.meals.confirm(id);
    const fixed = logMeal(deps, { mealId: id, mealType: "lunch", items: [{ food: mixRef, grams: 200 }] });
    expect(fixed).toMatchObject({
      ok: true,
      meal: { status: "pending", replacesId: id, description: "Mezcla" },
      day: { eaten: { kcal: 216.2 } },
      // It takes the place of the original: 432.4, not 648.6.
      dayIfConfirmed: { eaten: { kcal: 432.4 } },
    });
    // Corrected again before the yes: the same copy.
    expect(idOf(logMeal(deps, { mealId: id, mealType: "lunch", items: [{ food: mixRef, grams: 50 }] }))).toBe(idOf(fixed));
    deps.meals.confirm(idOf(fixed));
    expect(deps.meals.get(id)).toBeNull();
    expect(deps.meals.listConfirmed("2026-01-15", "2026-01-15", deps.timezone).map((m) => m.totals.kcal)).toEqual([108.1]);
  });
});

describe("get_meals", () => {
  it("gives today's confirmed meals with their totals against the active diet, and the pending one apart", () => {
    const { deps } = dietFixture();
    const logged = logMeal(deps, { mealType: "lunch", description: "Desayuno", items: [{ food: mixRef, grams: 100 }], origin: "text" });
    deps.meals.confirm(logged.ok ? logged.meal.id : -1);
    logMeal(deps, { mealType: "lunch", description: "Almuerzo", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "medium" });
    const result = getMeals(deps, {});
    expect(result).toMatchObject({
      ok: true,
      days: [{ date: "2026-01-15", meals: [{ description: "Desayuno" }], totals: { kcal: 216.2 } }],
      pending: [{ description: "Almuerzo", type: "lunch", label: "Comida de hoy, jueves 15" }],
    });
  });

  it("refuses a range longer than a month", () => {
    const { deps } = dietFixture();
    expect(getMeals(deps, { from: "2026-01-01", to: "2026-03-01" })).toMatchObject({ ok: false });
  });
});

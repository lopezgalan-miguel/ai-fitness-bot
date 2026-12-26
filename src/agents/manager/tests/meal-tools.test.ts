import { describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MealsRepo, type MealInput } from "../../../storage/repos/meals-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { confirmMeal, deleteMeal } from "../tools/meals.ts";

const USER_ID = 111111111;
const shownAt = new Date("2026-01-15T12:31:00Z");
const nextTurn = new Date("2026-01-15T12:35:00Z");

const lunch = (kcal: number): MealInput => ({
  type: "lunch",
  description: "Arroz con pollo",
  eatenAt: new Date("2026-01-15T12:30:00Z"),
  items: [{ food: "own:1", name: "Arroz cocido", grams: 150, per100g: { kcal: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2 }, estimated: false }],
  totals: { kcal, proteinG: 30, carbsG: 40, fatG: 10 },
  origin: "photo",
  confidence: "medium",
});

function setup() {
  const db = openDatabase(":memory:");
  const meals = new MealsRepo(db, USER_ID);
  const deps = { meals, plans: new PlansRepo(db, USER_ID), timezone: "Europe/Madrid", logger: createLogger("error", () => {}) };
  return { meals, deps };
}

describe("confirm_meal", () => {
  it("confirms a pending meal the user saw in an earlier message, and gives the day so far", () => {
    const { meals, deps } = setup();
    const breakfast = meals.savePending({ ...lunch(300), eatenAt: new Date("2026-01-15T07:30:00Z") }, new Date("2026-01-15T07:31:00Z"));
    meals.confirm(breakfast.id);
    const meal = meals.savePending(lunch(400), shownAt);
    // 300 + 400 = 700 kcal eaten today; no active diet, so no target.
    expect(confirmMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: meal.id })).toMatchObject({
      ok: true,
      meal: { id: meal.id, description: "Arroz con pollo", label: "Comida de hoy, jueves 15" },
      day: { date: "2026-01-15", eaten: { kcal: 700 }, target: null },
    });
    expect(meals.get(meal.id)?.status).toBe("confirmed");
  });

  it("refuses a meal logged or corrected in the same turn: the user has not seen it yet", () => {
    const { meals, deps } = setup();
    const meal = meals.savePending(lunch(400), shownAt);
    expect(confirmMeal({ ...deps, turnStartedAt: shownAt }, { mealId: meal.id })).toMatchObject({ ok: false, error: expect.stringMatching(/siguiente mensaje/) });
    meals.replacePending(meal.id, lunch(350), new Date("2026-01-15T12:36:00Z"));
    expect(confirmMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: meal.id })).toMatchObject({ ok: false });
    expect(meals.get(meal.id)?.status).toBe("pending");
  });

  it("refuses an unknown or already confirmed meal", () => {
    const { meals, deps } = setup();
    const meal = meals.savePending(lunch(400), shownAt);
    meals.confirm(meal.id);
    expect(confirmMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: meal.id })).toMatchObject({ ok: false });
    expect(confirmMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: 999 })).toMatchObject({ ok: false });
  });
});

describe("delete_meal", () => {
  it("removes a confirmed meal only after asking in an earlier turn, and gives the day without it", () => {
    const { meals, deps } = setup();
    const { id } = meals.savePending(lunch(400), shownAt);
    meals.confirm(id);
    const asked = { ...deps, turnStartedAt: nextTurn };
    expect(deleteMeal(asked, { mealId: id })).toMatchObject({ ok: true, deleted: false, meal: { label: "Comida de hoy, jueves 15" } });
    expect(deleteMeal(asked, { mealId: id })).toMatchObject({ ok: true, deleted: false });
    expect(meals.get(id)?.status).toBe("confirmed");
    expect(deleteMeal({ ...deps, turnStartedAt: new Date("2026-01-15T12:40:00Z") }, { mealId: id })).toMatchObject({
      ok: true,
      deleted: true,
      day: { date: "2026-01-15", eaten: { kcal: 0 } },
    });
    expect(meals.get(id)).toBeNull();
  });

  it("asks again when the request is more than a day old", () => {
    const { meals, deps } = setup();
    const { id } = meals.savePending(lunch(400), shownAt);
    meals.confirm(id);
    deleteMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: id });
    expect(deleteMeal({ ...deps, turnStartedAt: new Date("2026-01-17T12:00:00Z") }, { mealId: id })).toMatchObject({ deleted: false });
  });

  it("discards a pending meal at once: it counted for nothing", () => {
    const { meals, deps } = setup();
    const { id } = meals.savePending(lunch(400), shownAt);
    expect(deleteMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: id })).toMatchObject({ ok: true, deleted: true });
    expect(meals.listPending()).toEqual([]);
    expect(deleteMeal({ ...deps, turnStartedAt: nextTurn }, { mealId: id })).toMatchObject({ ok: false });
  });
});

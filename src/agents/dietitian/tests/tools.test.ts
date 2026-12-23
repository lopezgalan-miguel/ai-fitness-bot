import { describe, expect, it } from "vitest";
import {
  addFood,
  buildShoppingListTool,
  calculateRequirementsTool,
  findAlternativesTool,
  getActivePlan,
  savePlan,
} from "../tools/index.ts";
import { dietFixture, mixRef, weekOf } from "./fixtures.ts";

describe("calculate_requirements", () => {
  it("uses the profile, the active phase and the professional criteria", () => {
    const { deps } = dietFixture();
    expect(calculateRequirementsTool(deps)).toMatchObject({
      ok: true,
      phase: "Recomposición",
      energy: "maintenance",
      targetKcal: 2162,
      proteinG: 122,
      carbsG: 283,
      fatG: 60,
    });
  });

  it("uses the values the dietitian chooses inside the ranges, and shows the ranges", () => {
    const { deps } = dietFixture();
    // 2.2 g/kg × 61 kg = 134.2 g; fat 25 % of 2162.15 = 60.06 g; carbs (2162.15 − 536.8 − 540.54)/4 = 271.2 g
    expect(calculateRequirementsTool(deps, { settings: { proteinGPerKg: 2.2 } })).toMatchObject({
      ok: true,
      proteinG: 134,
      fatG: 60,
      carbsG: 271,
      settings: { energyPct: null, proteinGPerKg: 2.2, fatPctOfCalories: 25 },
      ranges: { proteinGPerKg: { min: 1.6, default: 2, max: 2.4 }, fatPctOfCalories: { min: 20, default: 25, max: 35 } },
    });
  });

  it("refuses a value outside its healthy range and gives no numbers", () => {
    const { deps } = dietFixture();
    expect(calculateRequirementsTool(deps, { settings: { proteinGPerKg: 3 } })).toEqual({
      ok: false,
      error: expect.stringMatching(/Proteína: 3 g\/kg está fuera del rango saludable \(1.6–2.4 g\/kg\)/),
    });
  });

  it("explains that the professional criteria are missing", () => {
    const { deps } = dietFixture();
    expect(calculateRequirementsTool({ ...deps, criteria: null })).toEqual({
      ok: false,
      error: expect.stringMatching(/criterios profesionales/),
    });
  });
});

describe("save_plan", () => {
  it("saves a plan within tolerance and budget as draft version 1 (7 kg × 2 €/kg = 14 €)", async () => {
    const { deps } = dietFixture();
    const result = await savePlan(deps, { plan: weekOf(1000), reason: "Primera dieta" });
    expect(result).toMatchObject({ ok: true, planId: 1, version: 1, cost: { totalEur: 14, partial: false } });
    expect(deps.plans.get(1)).toMatchObject({ status: "draft", reason: "Primera dieta" });
  });

  it("stores the values used and why, so they can be checked against the ranges later", async () => {
    const { deps } = dietFixture();
    const settings = { proteinGPerKg: 2, fatPctOfCalories: 25 };
    const result = await savePlan(deps, { plan: weekOf(1000), reason: "x", settings, settingsReason: "Primera dieta: valores medios" });
    expect(result).toMatchObject({ ok: true });
    expect(deps.plans.get(1)?.content).toMatchObject({
      energy: "maintenance",
      tdee: 2162,
      settings: { energyPct: null, proteinGPerKg: 2, fatPctOfCalories: 25 },
      settingsReason: "Primera dieta: valores medios",
    });
  });

  it("never saves a diet with a value outside its healthy range", async () => {
    const { deps } = dietFixture();
    const result = await savePlan(deps, { plan: weekOf(1000), reason: "x", settings: { fatPctOfCalories: 50 } });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Grasa: 50 % está fuera del rango saludable/) });
    expect(deps.plans.getLatestDraft("diet")).toBeNull();
  });

  it("rejects a plan outside tolerance and returns the deviation so the model can fix it", async () => {
    const { deps } = dietFixture();
    // 900 g a day: 1945.8 kcal, −10 % on calories and every macro.
    const result = await savePlan(deps, { plan: weekOf(900), reason: "x" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/tolerancia/) });
    expect(!result.ok && result.days?.[0]).toMatchObject({
      day: "mon",
      totals: { kcal: 1945.8 },
      deviationPct: { kcal: -10, proteinG: -10, carbsG: -10, fatG: -10 },
    });
    expect(deps.plans.getLatestDraft("diet")).toBeNull();
  });

  it("rejects a plan over the weekly budget", async () => {
    const { deps } = dietFixture();
    deps.profiles.save({ ...deps.profiles.get(), weeklyFoodBudgetEur: 10 });
    const result = await savePlan(deps, { plan: weekOf(1000), reason: "x" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/presupuesto.*14.*10/) });
  });

  it("rejects unknown foods and malformed plans with errors the model can act on", async () => {
    const { deps } = dietFixture();
    expect(await savePlan(deps, { plan: weekOf(1000, "usda:5"), reason: "x" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/usda:5/),
    });
    expect(await savePlan(deps, { plan: { days: [] }, reason: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/days/) });
  });

  it("logs every call", async () => {
    const { deps, lines } = dietFixture();
    await savePlan(deps, { plan: weekOf(900), reason: "x" });
    await savePlan(deps, { plan: weekOf(1000), reason: "x" });
    const calls = lines.map((l) => JSON.parse(l)).filter((e) => e.msg === "tool_called" && e.tool === "save_plan");
    expect(calls.map((c) => c.ok)).toEqual([false, true]);
  });
});

describe("interview pending: a generic diet only if the user accepted it", () => {
  it("save_plan refuses the diet and says the manager must ask the user first", async () => {
    const { deps } = dietFixture({ smartGoal: false });
    expect(await savePlan(deps, { plan: weekOf(1000), reason: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/entrevista.*objetivo SMART.*genérica/s),
    });
    expect(deps.plans.getLatestDraft("diet")).toBeNull();
  });

  it("with the user's yes, saves it marked as generic", async () => {
    const { deps } = dietFixture({ smartGoal: false });
    const saved = await savePlan({ ...deps, generic: true }, { plan: weekOf(1000), reason: "x" });
    expect(saved).toMatchObject({ ok: true, generic: true });
    expect(deps.plans.getLatestDraft("diet")?.content).toMatchObject({ generic: true });
  });

  it("without agreed phases, a generic diet is a maintenance diet", async () => {
    const { deps } = dietFixture({ phases: false });
    expect(calculateRequirementsTool(deps)).toMatchObject({ ok: false });
    expect(calculateRequirementsTool({ ...deps, generic: true })).toMatchObject({
      ok: true,
      energy: "maintenance",
      phase: expect.stringMatching(/genérica/i),
      targetKcal: 2162,
    });
  });

  it("is not generic once the interview is complete, whatever the flag says", async () => {
    const { deps } = dietFixture();
    expect(await savePlan({ ...deps, generic: true }, { plan: weekOf(1000), reason: "x" })).toMatchObject({ ok: true, generic: false });
  });
});

describe("plan tools", () => {
  it("gives the shopping list and cost of the latest draft", async () => {
    const { deps } = dietFixture();
    await savePlan(deps, { plan: weekOf(1000), reason: "x" });
    expect(await buildShoppingListTool(deps, {})).toEqual({
      ok: true,
      planId: 1,
      sections: [{ section: "Despensa", items: [{ ref: mixRef, name: "Mezcla de prueba", grams: 7000 }] }],
      cost: { totalEur: 14, partial: false, unpriced: [] },
      webPrices: [],
      approximate: true,
    });
  });

  it("the shopping list and the cost name a USDA food in Spanish, not with USDA's English description", async () => {
    const { deps } = dietFixture();
    const per100g = { kcal: 120, proteinG: 22.5, carbsG: 0, fatG: 2.62 };
    deps.foods.saveUsda([{ fdcId: 171477, name: "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw", per100g }]);
    deps.foods.saveUsdaSpanishNames([{ fdcId: 171477, nameEs: "Pechuga de pollo cruda" }]);
    const plan = weekOf(1000);
    plan.days[0]!.meals[0]!.items.push({ food: "usda:171477", grams: 150 });
    deps.plans.saveDraft("diet", { plan, targets: { targetKcal: 2162, proteinG: 122, carbsG: 283, fatG: 60 }, phase: "Recomposición" }, "x");
    const result = await buildShoppingListTool(deps, {});
    expect(result).toMatchObject({
      ok: true,
      sections: [
        { section: "Despensa", items: [{ name: "Mezcla de prueba" }] },
        { section: "Otros", items: [{ ref: "usda:171477", name: "Pechuga de pollo cruda", grams: 150 }] },
      ],
      cost: { partial: true, unpriced: ["Pechuga de pollo cruda"] },
    });
  });

  it("after a revision is activated, the shopping list uses the active plan, not the discarded draft", async () => {
    const { deps } = dietFixture();
    await savePlan(deps, { plan: weekOf(1000), reason: "v1" });
    const v2 = await savePlan(deps, { plan: { ...weekOf(1000), notes: "revisada" }, reason: "v2" });
    deps.plans.activate(v2.ok ? v2.planId : -1);
    expect(await buildShoppingListTool(deps, {})).toMatchObject({ ok: true, planId: 2 });
  });

  it("reads the active plan and the pending draft", async () => {
    const { deps } = dietFixture();
    expect(getActivePlan(deps)).toEqual({ ok: true, active: null, draft: null });
    await savePlan(deps, { plan: weekOf(1000), reason: "x" });
    expect(getActivePlan(deps)).toMatchObject({ ok: true, active: null, draft: { id: 1, version: 1 } });
  });

  it("proposes alternatives from the same exchange group, without the user's exclusions", async () => {
    const { deps } = dietFixture();
    const result = await findAlternativesTool(deps, { food: mixRef, grams: 1000 });
    // 2162 kcal / 2 kcal per g = 1081 g of the alternative.
    expect(result).toMatchObject({ ok: true, alternatives: [{ name: "Mezcla alternativa", grams: 1081, pricePerKg: 1.5 }] });
  });

  it("adds a food the user dictates, which then wins in lookups", async () => {
    const { deps } = dietFixture();
    const added = addFood(deps, { name: "Bizcocho casero", per100g: { kcal: 380, proteinG: 6, carbsG: 50, fatG: 17 }, origin: "user" });
    expect(added).toMatchObject({ ok: true, food: { name: "Bizcocho casero", origin: "user" } });
    expect(addFood(deps, { name: "x", per100g: { kcal: 5000, proteinG: 0, carbsG: 0, fatG: 0 }, origin: "user" })).toMatchObject({ ok: false });
  });

  it("keeps the weight of one piece when the user gives it, so the menu and the list count pieces", () => {
    const { deps } = dietFixture();
    const added = addFood(deps, { name: "Huevo campero", per100g: { kcal: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5 }, unitWeightG: 60, origin: "user" });
    expect(added).toMatchObject({ ok: true, food: { name: "Huevo campero", unitWeightG: 60 } });
  });

  it("never lets a model estimate replace a food the author or the user gave", () => {
    const { deps } = dietFixture();
    const estimate = { name: "mezcla de prueba", per100g: { kcal: 999 / 2, proteinG: 1, carbsG: 1, fatG: 1 }, origin: "estimated" };
    expect(addFood(deps, estimate)).toMatchObject({ ok: false, error: expect.stringMatching(/ya existe/i) });
    expect(deps.foods.findOwn("Mezcla de prueba")[0]).toMatchObject({ origin: "seed", per100g: { kcal: 216.2 } });
  });
});

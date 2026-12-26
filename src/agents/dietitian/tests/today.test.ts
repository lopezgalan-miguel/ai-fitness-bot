import { describe, expect, it } from "vitest";
import { todayMeals } from "../today.ts";
import { savePlan } from "../tools/index.ts";
import { logMeal } from "../tools/meals.ts";
import { dietFixture, mixRef, TODAY, weekOf } from "./fixtures.ts";

// TODAY is 2026-01-15T10:00:00Z, 11:00 in Madrid. "Mezcla de prueba": 216.2 kcal, 12.2 P, 28.3 C, 6 G per 100 g.
function confirmed(deps: ReturnType<typeof dietFixture>["deps"], grams: number, mealType: string, description: string, time: string, date?: string) {
  const result = logMeal(deps, { mealType, description, items: [{ food: mixRef, grams }], origin: "text", time, date });
  deps.meals.confirm(result.ok ? result.meal.id : -1);
}

describe("todayMeals (/hoy)", () => {
  it("lists today's confirmed meals in local time, the total and what is left of the diet", async () => {
    const { deps } = dietFixture();
    const diet = await savePlan(deps, { plan: weekOf(1000), reason: "Primera dieta" });
    deps.plans.activate(diet.ok ? diet.planId : -1);
    confirmed(deps, 200, "breakfast", "Avena", "08:30");
    confirmed(deps, 100, "extra", "Plátano", "10:45");
    confirmed(deps, 100, "dinner", "Tortilla", "21:00", "2026-01-14");
    // 300 g: 648.6 kcal, 36.6 g protein, 84.9 g carbs, 18 g fat. Left: 2162 − 648.6 = 1513.4 → 1513; 122 − 36.6 = 85.4 → 85; 283 − 84.9 = 198.1 → 198; 60 − 18 = 42.
    expect(todayMeals({ meals: deps.meals, plans: deps.plans, timezone: deps.timezone, now: TODAY })).toBe(
      [
        "Hoy llevas 2 comidas:",
        "- 08:30 Desayuno: Avena, 432 kcal",
        "- 10:45 Comida extra: Plátano, 216 kcal",
        "Total: 649 kcal, 37 g de proteínas, 85 g de hidratos y 18 g de grasas.",
        "Objetivo de tu dieta: 2162 kcal, 122 g de proteínas, 283 g de hidratos y 60 g de grasas.",
        "Te quedan 1513 kcal, 85 g de proteínas, 198 g de hidratos y 42 g de grasas.",
      ].join("\n"),
    );
  });

  it("says what goes over the target, the pending meal, and that there is no diet to compare with", () => {
    const { deps } = dietFixture();
    expect(todayMeals({ meals: deps.meals, plans: deps.plans, timezone: deps.timezone, now: TODAY })).toBe(
      "Hoy aún no has registrado ninguna comida.\nNo tienes una dieta activa con la que compararlo.",
    );
    logMeal(deps, { mealType: "dinner", date: "2026-01-14", description: "Lentejas", items: [{ food: mixRef, grams: 100 }], origin: "text" });
    logMeal(deps, { mealType: "lunch", description: "Arroz", items: [{ food: mixRef, grams: 250 }], origin: "photo", confidence: "medium" });
    expect(todayMeals({ meals: deps.meals, plans: deps.plans, timezone: deps.timezone, now: TODAY })).toContain(
      "Pendiente de confirmar:\n- Cena de ayer, miércoles 14: Lentejas (216 kcal)\n- Comida de hoy, jueves 15: Arroz (541 kcal)\nDime si las registro.",
    );
  });

  it("shows what is left as the rounded target minus the rounded total, so the lines add up", async () => {
    const { deps } = dietFixture();
    const diet = await savePlan(deps, { plan: weekOf(1000), reason: "Primera dieta" });
    deps.plans.activate(diet.ok ? diet.planId : -1);
    confirmed(deps, 150, "breakfast", "Cuenco", "10:00");
    // 150 g: 42.45 → 42.5 g carbs, shown as 43; 283 − 43 = 240 (not round(240.5) = 241).
    const reply = todayMeals({ meals: deps.meals, plans: deps.plans, timezone: deps.timezone, now: TODAY });
    expect(reply).toContain("Total: 324 kcal, 18 g de proteínas, 43 g de hidratos y 9 g de grasas.");
    expect(reply).toContain("Te quedan 1838 kcal, 104 g de proteínas, 240 g de hidratos y 51 g de grasas.");
  });

  it("marks the macros eaten beyond the target", async () => {
    const { deps } = dietFixture();
    const diet = await savePlan(deps, { plan: weekOf(1000), reason: "Primera dieta" });
    deps.plans.activate(diet.ok ? diet.planId : -1);
    confirmed(deps, 1100, "breakfast", "Todo el día", "10:00");
    // 1100 g: 2378.2 kcal (216.2 over), 134.2 P (12.2 over), 311.3 C (28.3 over), 66 G (6 over).
    expect(todayMeals({ meals: deps.meals, plans: deps.plans, timezone: deps.timezone, now: TODAY })).toContain(
      "Vas por encima del objetivo: 216 kcal, 12 g de proteínas, 28 g de hidratos y 6 g de grasas.",
    );
  });
});

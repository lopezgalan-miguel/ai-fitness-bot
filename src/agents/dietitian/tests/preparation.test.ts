import { describe, expect, it } from "vitest";
import type { DietPlan } from "../../../domain/diet.ts";
import { savePlan, type StoredDietPlan } from "../tools/index.ts";
import { dietFixture, weekOf } from "./fixtures.ts";

const cooked = (grams: number, preparation: string): DietPlan => {
  const plan = structuredClone(weekOf(grams));
  for (const day of plan.days) day.meals[0]!.preparation = preparation;
  return plan;
};

describe("save_plan with the preparation of the meals", () => {
  it("keeps it, also when the code moves the grams", async () => {
    const { deps } = dietFixture();
    const result = await savePlan(deps, { plan: cooked(900, "Hornea la mezcla 20 minutos."), reason: "Con preparación" });
    if (!result.ok) throw new Error(result.error);
    expect(result.adjustedGrams).toBe(true);
    const { plan } = deps.plans.get(result.planId)!.content as StoredDietPlan;
    expect(plan.days.every((day) => day.meals[0]!.preparation === "Hornea la mezcla 20 minutos.")).toBe(true);
  });

  it("rejects one that names a food the user does not eat", async () => {
    const { deps } = dietFixture();
    const result = await savePlan(deps, { plan: cooked(1000, "Saltea con (cerdo) en dados."), reason: "x" });
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("no come") });
    expect(deps.plans.getLatestDraft("diet")).toBeNull();
  });
});

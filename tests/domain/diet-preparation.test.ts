import { describe, expect, it } from "vitest";
import { DAYS, dietPlanSchema, macroShares } from "../../src/domain/diet.ts";

const plan = (preparation?: string) => ({
  days: DAYS.map((day) => ({ day, meals: [{ name: "Cena", items: [{ food: "own:1", grams: 100 }], ...(preparation === undefined ? {} : { preparation }) }] })),
});

describe("the preparation of a meal", () => {
  it("is optional: the plans saved before it existed are still valid", () => {
    expect(dietPlanSchema.safeParse(plan()).success).toBe(true);
  });

  it.each(["Saltea 5 minutos a fuego fuerte y sirve.", "Hornea a 180 grados, 20 minutos.", "Corta en 2 gajos."])("accepts «%s»", (text) => {
    expect(dietPlanSchema.safeParse(plan(text)).success).toBe(true);
  });

  it.each(["Cuece 80 g de arroz.", "Añade 100gramos de pollo", "Unas 300 kcal", "x".repeat(301)])("rejects amounts and long texts: «%s»", (text) => {
    expect(dietPlanSchema.safeParse(plan(text)).success).toBe(false);
  });
});

describe("macroShares", () => {
  it("counts 4, 4 and 9 kcal per gram", () => {
    expect(macroShares({ proteinG: 25, carbsG: 50, fatG: 100 / 9 })).toEqual({ proteinPct: 25, carbsPct: 50, fatPct: 25 });
  });
  it("has no shares without macros", () => {
    expect(macroShares({ proteinG: 0, carbsG: 0, fatG: 0 })).toBeNull();
  });
});

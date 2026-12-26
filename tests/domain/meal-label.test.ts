import { describe, expect, it } from "vitest";
import { mealLabel } from "../../src/domain/meals.ts";

// 2026-12-26 is a Saturday.
describe("mealLabel", () => {
  it("says the meal and its day in words, with the month when it is not recent", () => {
    expect(mealLabel("breakfast", "2026-12-26", "2026-12-26")).toBe("Desayuno de hoy, sábado 26");
    expect(mealLabel("mid_morning", "2026-12-25", "2026-12-26")).toBe("Almuerzo de ayer, viernes 25");
    expect(mealLabel("extra", "2026-12-20", "2026-12-26")).toBe("Comida extra del domingo 20 de diciembre");
    expect(mealLabel(null, "2026-12-26", "2026-12-26")).toBe("Comida sin tipo de hoy, sábado 26");
  });
});

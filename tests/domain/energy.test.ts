import { describe, expect, it } from "vitest";
import { activityMet, burnedKcal, strengthMet } from "../../src/domain/energy.ts";

describe("energy of a workout", () => {
  it("takes the MET of the activity and its intensity from the Compendium", () => {
    expect(activityMet("Kárate", "low")).toBe(5.3);
    expect(activityMet("kárate", "moderate")).toBe(10.3);
    expect(activityMet("Carrera continua", "low")).toBe(7.5);
    expect(activityMet("Bici estática", "moderate")).toBe(6.8);
    expect(activityMet("Salida en bici", "moderate")).toBe(7);
    expect(activityMet("Escalada", "high")).toBe(7.3);
    expect(activityMet("Subir escaleras", "high")).toBe(9.3);
  });

  it("has no figure for an activity it does not know, instead of making one up", () => {
    expect(activityMet("Petanca", "low")).toBeNull();
    // Not "remo" inside another word.
    expect(activityMet("Extremo", "low")).toBeNull();
  });

  it("counts a hard strength session as vigorous", () => {
    expect(strengthMet(null)).toBe(3.5);
    expect(strengthMet(7)).toBe(3.5);
    expect(strengthMet(8)).toBe(6);
  });

  it("is MET × kg × hours", () => {
    // 10.3 × 61 × 1.5 = 942.45
    expect(burnedKcal(10.3, 61, 90)).toBe(942);
  });
});

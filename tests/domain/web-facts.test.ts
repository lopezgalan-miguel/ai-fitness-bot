import { describe, expect, it } from "vitest";
import { missingNutrition, missingPrice, toPer100g, toPricePerKg } from "../../src/domain/web-facts.ts";

const TEXT = "Por 100 g: 1.046 kJ / 250 kcal, proteínas 8,5 g, hidratos 40 g, grasas 5 g";
const facts = { grams: 100, kcal: 250, proteinG: 8.5, carbsG: 40, fatG: 5 };

describe("nutrition facts read on the web", () => {
  it("accepts figures that are in the text, with a decimal comma or point", () => {
    expect(missingNutrition(TEXT, facts)).toEqual([]);
    expect(missingNutrition(TEXT.replace("8,5", "8.5"), facts)).toEqual([]);
  });

  it("names every figure that is not in the text", () => {
    expect(missingNutrition(TEXT, { ...facts, proteinG: 9, fatG: 6 })).toEqual(["proteínas", "grasas"]);
    expect(missingNutrition("Avena", facts)).toEqual(["gramos", "kcal", "proteínas", "hidratos", "grasas"]);
  });

  it("does not take kilojoules for kcal", () => {
    expect(missingNutrition(TEXT, { ...facts, kcal: 1046 })).toEqual(["kcal"]);
  });

  it("does not take part of a longer number", () => {
    expect(missingNutrition(TEXT, { ...facts, kcal: 25 })).toEqual(["kcal"]);
  });

  it("does not take millilitres for grams", () => {
    expect(missingNutrition(TEXT.replace("100 g", "100 ml"), facts)).toEqual(["gramos"]);
  });

  it("converts a serving to 100 g, to two decimals", () => {
    expect(toPer100g({ grams: 30, kcal: 120, proteinG: 3, carbsG: 20, fatG: 2.4 })).toEqual({ kcal: 400, proteinG: 10, carbsG: 66.67, fatG: 8 });
  });
});

describe("prices read on the web", () => {
  it("accepts a package price in euros with its weight", () => {
    const price = { priceEur: 1.95, amount: 500, unit: "g" } as const;
    expect(missingPrice("Copos de avena 500 g, 1,95 €", price)).toEqual([]);
    expect(toPricePerKg(price)).toBe(3.9);
  });

  it("reads thousands of grams and the euro sign before the figure", () => {
    expect(missingPrice("Arroz 1.250 g por €3,50", { priceEur: 3.5, amount: 1250, unit: "g" })).toEqual([]);
  });

  it.each(["2.35€/kg", "2,35 euros por kilo", "2,35 EUR el kilo"])("takes a price per kilo as one kilo: %s", (text) => {
    const price = { priceEur: 2.35, amount: 1, unit: "kg" } as const;
    expect(missingPrice(text, price)).toEqual([]);
    expect(toPricePerKg(price)).toBe(2.35);
  });

  it("rejects another currency, another price and another weight", () => {
    const price = { priceEur: 1.95, amount: 500, unit: "g" } as const;
    expect(missingPrice("Oats 500 g, $1.95", price)).toEqual(["precio en euros"]);
    expect(missingPrice("Avena 400 g, 2,10 €", price)).toEqual(["precio en euros", "cantidad"]);
  });
});

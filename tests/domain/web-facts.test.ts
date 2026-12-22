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

  it.each([
    "Por 100 g. Valor energético (kJ/kcal): 556/133. Proteínas 8 g, hidratos 20 g, grasas 2 g",
    "Por 100 g. Energía (kJ) 556, Energía (kcal) 133. Proteínas 8 g, hidratos 20 g, grasas 2 g",
    "Por 100 g: 556 kilojulios, 133 kcal, proteínas 8 g, hidratos 20 g, grasas 2 g",
  ])("does not take kilojoules for kcal when the unit is elsewhere: %s", (text) => {
    const label = { grams: 100, proteinG: 8, carbsG: 20, fatG: 2 };
    expect(missingNutrition(text, { ...label, kcal: 556 })).toEqual(["kcal"]);
    expect(missingNutrition(text, { ...label, kcal: 133 })).toEqual([]);
  });

  it("accepts a drink with alcohol, whose energy is not in its macros", () => {
    const text = "Vino tinto, 100 g: 356 kJ / 85 kcal, proteínas 0,1 g, hidratos 2,6 g, grasas 0 g";
    expect(missingNutrition(text, { grams: 100, kcal: 85, proteinG: 0.1, carbsG: 2.6, fatG: 0 })).toEqual([]);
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

  it("does not cross the package price with the price per kilo", () => {
    const text = "Copos de avena 500 g. 1,95 € (3,90 €/kg)";
    expect(missingPrice(text, { priceEur: 1.95, amount: 500, unit: "g" })).toEqual([]);
    expect(missingPrice(text, { priceEur: 3.9, amount: 1, unit: "kg" })).toEqual([]);
    expect(missingPrice(text, { priceEur: 1.95, amount: 1, unit: "kg" })).not.toEqual([]);
    expect(missingPrice(text, { priceEur: 3.9, amount: 500, unit: "g" })).not.toEqual([]);
  });

  it("does not take the price or the basis of 100 g for the package", () => {
    const text = "Avena 500 g 1,95 € (0,39 €/100 g). Por 100 g: 370 kcal";
    expect(missingPrice(text, { priceEur: 0.39, amount: 100, unit: "g" })).toEqual([]);
    expect(missingPrice(text, { priceEur: 0.39, amount: 500, unit: "g" })).not.toEqual([]);
    expect(missingPrice(text, { priceEur: 1.95, amount: 100, unit: "g" })).not.toEqual([]);
  });

  it("counts every piece of a multipack", () => {
    const text = "Yogur 4 x 125 g 1,20 €";
    expect(missingPrice(text, { priceEur: 1.2, amount: 500, unit: "g" })).toEqual([]);
    expect(missingPrice(text, { priceEur: 1.2, amount: 125, unit: "g" })).not.toEqual([]);
  });

  it("takes the same weight in grams or kilos, and not the end of a spaced thousand", () => {
    expect(missingPrice("Avena 0,5 kg, 1,95 €", { priceEur: 1.95, amount: 500, unit: "g" })).toEqual([]);
    expect(missingPrice("Arroz 1 250 g, 3,50 €", { priceEur: 3.5, amount: 250, unit: "g" })).not.toEqual([]);
  });

  it("does not take a weight after the euro sign for a price", () => {
    expect(missingPrice("Avena 1,95 € 500 g", { priceEur: 500, amount: 500, unit: "g" })).not.toEqual([]);
  });

  it("rejects another currency, another price and another weight", () => {
    const price = { priceEur: 1.95, amount: 500, unit: "g" } as const;
    expect(missingPrice("Oats 500 g, $1.95", price)).toEqual(["precio en euros"]);
    expect(missingPrice("Avena 400 g, 2,10 €", price)).toEqual(["precio en euros", "cantidad"]);
  });
});

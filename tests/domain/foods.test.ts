import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { foodKey, loadFoodsSeed, parseFoodRef, isExcludedFood } from "../../src/domain/foods.ts";

function file(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "foods-")), "foods.seed.json");
  writeFileSync(path, content);
  return path;
}

const rice = {
  name: "Arroz blanco",
  aliases: ["arroz"],
  per100g: { kcal: 350, proteinG: 7, carbsG: 78, fatG: 1 },
  pricePerKg: 1.5,
  exchangeGroup: "cereales",
  shopSection: "Despensa",
};

describe("foodKey", () => {
  it("ignores case, accents and extra spaces", () => {
    expect(foodKey("  Plátano  de Canarias ")).toBe("platano de canarias");
  });
});

describe("parseFoodRef", () => {
  it("accepts the three sources and rejects anything else", () => {
    expect(parseFoodRef("own:3")).toEqual({ source: "own", id: "3" });
    expect(parseFoodRef("usda:171477")).toEqual({ source: "usda", id: "171477" });
    expect(parseFoodRef("off:3017624010701")).toEqual({ source: "off", id: "3017624010701" });
    expect(parseFoodRef("web:1")).toBeNull();
    expect(parseFoodRef("own:")).toBeNull();
  });
});

describe("loadFoodsSeed", () => {
  it("loads a valid list, with cooked foods pointing at their raw food", () => {
    const cooked = { name: "Arroz cocido", per100g: { kcal: 130, proteinG: 2.7, carbsG: 28, fatG: 0.3 }, cookedFrom: { food: "Arroz blanco", yield: 2.7 } };
    const result = loadFoodsSeed(file(JSON.stringify({ foods: [rice, cooked] })));
    expect(result).toMatchObject({ ok: true, foods: [{ name: "Arroz blanco", aliases: ["arroz"] }, { name: "Arroz cocido", aliases: [] }] });
  });

  it("reports a missing file and the shipped template, which is empty on purpose", () => {
    expect(loadFoodsSeed("/nonexistent/foods.json")).toMatchObject({ ok: false, reason: "missing" });
    const template = new URL("../../config/foods.seed.example.json", import.meta.url).pathname;
    expect(loadFoodsSeed(template)).toEqual({ ok: true, foods: [] });
  });

  it("rejects impossible values and a cooked food whose raw food is not in the list", () => {
    const bad = { ...rice, per100g: { kcal: 2000, proteinG: 7, carbsG: 78, fatG: 1 } };
    expect(loadFoodsSeed(file(JSON.stringify({ foods: [bad] })))).toMatchObject({ ok: false, reason: "invalid" });
    const orphan = { ...rice, name: "Pasta cocida", cookedFrom: { food: "Pasta", yield: 2.2 } };
    expect(loadFoodsSeed(file(JSON.stringify({ foods: [orphan] })))).toMatchObject({
      ok: false,
      detail: expect.stringMatching(/Pasta/),
    });
  });

  it("accepts the USDA food a value comes from, and rejects a malformed source", () => {
    const sourced = { ...rice, source: { usdaFdcId: 169760, name: "Rice, white, medium-grain, raw, unenriched" } };
    expect(loadFoodsSeed(file(JSON.stringify({ foods: [sourced] })))).toMatchObject({ ok: true, foods: [{ source: sourced.source }] });
    const bad = { ...rice, source: { usdaFdcId: -1, name: "" } };
    expect(loadFoodsSeed(file(JSON.stringify({ foods: [bad] })))).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("rejects two foods with the same name", () => {
    expect(loadFoodsSeed(file(JSON.stringify({ foods: [rice, { ...rice, name: "arroz BLANCO" }] })))).toMatchObject({
      ok: false,
      reason: "invalid",
    });
  });
});

describe("isExcludedFood", () => {
  it("matches whole words from their start, singular or plural", () => {
    expect(isExcludedFood({ name: "Pechuga de pollo cruda", aliases: [] }, ["pollo"])).toBe(true);
    expect(isExcludedFood({ name: "Repollo", aliases: ["col"] }, ["pollo"])).toBe(false);
    expect(isExcludedFood({ name: "Berenjena", aliases: [] }, ["Berenjenas"])).toBe(true);
    expect(isExcludedFood({ name: "Berenjena", aliases: [] }, [" "])).toBe(false);
  });
});

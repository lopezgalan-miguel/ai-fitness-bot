import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cookedYield, parseFoodsSeed } from "../../src/domain/foods.ts";
import { buildFoodsSeed, fetchUsdaFoods, parseSeedSources } from "../../src/foods/seed-builder.ts";
import type { UsdaClient, UsdaFoodDetail } from "../../src/foods/usda.ts";

// Fictitious values, round on purpose: these tests check the arithmetic, not USDA's data.
const rawRice: UsdaFoodDetail = { fdcId: 1, name: "Rice, raw", per100g: { kcal: 360, proteinG: 7, carbsG: 80, fatG: 1 }, unitWeightG: null };
const cookedRice: UsdaFoodDetail = { fdcId: 2, name: "Rice, cooked", per100g: { kcal: 130, proteinG: 2.5, carbsG: 28.5, fatG: 0.3 }, unitWeightG: null };
const egg: UsdaFoodDetail = { fdcId: 3, name: "Egg, whole, raw", per100g: { kcal: 143, proteinG: 12.6, carbsG: 0.72, fatG: 9.51 }, unitWeightG: 44 };

describe("cookedYield", () => {
  it("keeps the main macro of the raw food: cooking changes the water, not the starch or the protein", () => {
    // 80 g of carbs per 100 g raw end up in 80 / 28.5 = 2.807 g of cooked rice per raw gram.
    expect(cookedYield(rawRice.per100g, cookedRice.per100g)).toBe(2.81);
    // Chicken: 22.5 g of protein raw, 31 g cooked → 0.73 g cooked per raw gram.
    expect(cookedYield({ kcal: 120, proteinG: 22.5, carbsG: 0, fatG: 2.6 }, { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 })).toBe(0.73);
  });

  it("gives null when the cooked food lacks the macro, instead of dividing by zero", () => {
    expect(cookedYield(rawRice.per100g, { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 })).toBeNull();
  });
});

describe("parseSeedSources", () => {
  it("accepts the list of foods to fetch and rejects an entry without its USDA id", () => {
    expect(parseSeedSources({ foods: [{ name: "Arroz blanco", usdaFdcId: 1 }] })).toMatchObject({ ok: true });
    expect(parseSeedSources({ foods: [{ name: "Arroz blanco" }] })).toMatchObject({ ok: false, detail: expect.stringMatching(/usdaFdcId/) });
  });

  it("accepts the shipped template, which is empty on purpose", () => {
    const template = new URL("../../config/foods.seed.sources.example.json", import.meta.url).pathname;
    expect(parseSeedSources(JSON.parse(readFileSync(template, "utf8")))).toEqual({ ok: true, sources: { foods: [] } });
  });
});

describe("buildFoodsSeed", () => {
  const sources = {
    foods: [
      { name: "Arroz blanco", aliases: ["arroz"], usdaFdcId: 1, pricePerKg: 1.2, exchangeGroup: "Cereales", shopSection: "Despensa", priceNote: "Mercadona" },
      { name: "Arroz blanco cocido", aliases: ["arroz cocido"], usdaFdcId: 2, cookedFrom: "Arroz blanco", exchangeGroup: "Cereales" },
      { name: "Huevo", usdaFdcId: 3, pricePerKg: 3.7 },
    ],
  };
  const fetched = new Map([rawRice, cookedRice, egg].map((food) => [food.fdcId, food]));

  it("takes the values and the piece from USDA, the rest from the sources, and computes the cooked yield", () => {
    const result = buildFoodsSeed(parseSeedSources(sources).ok ? sources : { foods: [] }, fetched, []);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.foods).toEqual([
      {
        name: "Arroz blanco",
        aliases: ["arroz"],
        per100g: rawRice.per100g,
        pricePerKg: 1.2,
        exchangeGroup: "Cereales",
        shopSection: "Despensa",
        source: { usdaFdcId: 1, name: "Rice, raw" },
      },
      {
        name: "Arroz blanco cocido",
        aliases: ["arroz cocido"],
        per100g: cookedRice.per100g,
        exchangeGroup: "Cereales",
        cookedFrom: { food: "Arroz blanco", yield: 2.81 },
        source: { usdaFdcId: 2, name: "Rice, cooked" },
      },
      { name: "Huevo", aliases: [], per100g: egg.per100g, pricePerKg: 3.7, unitWeightG: 44, source: { usdaFdcId: 3, name: "Egg, whole, raw" } },
    ]);
    // What it writes is a list the bot loads.
    expect(parseFoodsSeed({ foods: result.foods })).toMatchObject({ ok: true });
  });

  it("keeps the foods added by hand that are not in the sources, and replaces those that are", () => {
    const own = { name: "Gazpacho casero", aliases: [], per100g: { kcal: 60, proteinG: 1, carbsG: 5, fatG: 4 } };
    const stale = { name: "Huevo", aliases: [], per100g: { kcal: 1, proteinG: 0, carbsG: 0, fatG: 0 } };
    const result = buildFoodsSeed(sources, fetched, [own, stale]);
    expect(result.ok && result.foods.map((food) => food.name)).toEqual(["Arroz blanco", "Arroz blanco cocido", "Huevo", "Gazpacho casero"]);
    expect(result.ok && result.foods[2]?.per100g.kcal).toBe(143);
  });

  it("lists the foods it could not build: not fetched, or cooked from a food missing from the list", () => {
    const result = buildFoodsSeed(
      { foods: [{ name: "Huevo", usdaFdcId: 3 }, { name: "Pasta cocida", usdaFdcId: 9, cookedFrom: "Pasta" }, { name: "Patata cocida", usdaFdcId: 2, cookedFrom: "Patata" }] },
      fetched,
      [],
    );
    expect(result).toEqual({
      ok: false,
      errors: ["Pasta cocida: USDA no devolvió el alimento 9", "Patata cocida: su alimento crudo, Patata, no está en la lista"],
    });
  });
});

describe("fetchUsdaFoods", () => {
  it("asks USDA once per id, and reports the ids it could not get", async () => {
    const asked: number[] = [];
    const usda: Pick<UsdaClient, "food"> = {
      async food(fdcId) {
        asked.push(fdcId);
        return fdcId === 3 ? { ok: true, food: egg } : { ok: false, error: "USDA: no encontrado" };
      },
    };
    const result = await fetchUsdaFoods(usda, [3, 3, 7]);
    expect(asked).toEqual([3, 7]);
    expect([...result.foods.keys()]).toEqual([3]);
    expect(result.errors).toEqual(["7: USDA: no encontrado"]);
  });
});

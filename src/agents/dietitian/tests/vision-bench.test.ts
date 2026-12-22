import { describe, expect, it } from "vitest";
import { createLookup } from "../../../foods/lookup.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { FoodsRepo } from "../../../storage/repos/foods-repo.ts";
import type { PhotoAnalysis } from "../vision.ts";
import { parseBenchDishes, renderVisionBench, runVisionBench } from "../vision-bench.ts";

const logger = createLogger("error", () => {});

function lookupWith() {
  const foods = new FoodsRepo(openDatabase(":memory:"), 1);
  foods.saveOwn({ name: "Arroz blanco cocido", per100g: { kcal: 130, proteinG: 2.7, carbsG: 28, fatG: 0.3 }, origin: "user" });
  foods.saveOwn({ name: "Pollo a la plancha", per100g: { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 }, origin: "user" });
  return createLookup({ foods, usda: null, off: null, logger });
}

const dishes = parseBenchDishes({
  dishes: [
    { photo: "01.jpg", items: [{ name: "Arroz blanco cocido", grams: 180 }, { name: "Pollo a la plancha", grams: 120 }] },
    { photo: "02.jpg", caption: "cena", items: [{ name: "Arroz blanco cocido", grams: 200 }] },
  ],
});

describe("runVisionBench", () => {
  it("reads every weighed dish with the model and compares its estimate with the scale, through the food lookup", async () => {
    if (!dishes.ok) throw new Error(dishes.detail);
    const seen: string[] = [];
    const answers: Record<string, PhotoAnalysis> = {
      "01.jpg": {
        kind: "meal",
        description: "Arroz con pollo",
        items: [
          { name: "Arroz blanco cocido", englishQuery: "rice cooked", grams: 200 },
          { name: "Salsa misteriosa", englishQuery: "mystery sauce", grams: 30 },
        ],
        confidence: "medium",
      },
      "02.jpg": { kind: "other", description: "Borroso" },
    };
    const result = await runVisionBench(
      {
        lookup: lookupWith(),
        readPhoto: (file) => ({ data: new Uint8Array([1]), mediaType: file.endsWith(".png") ? "image/png" : "image/jpeg" }),
        analyze: async (input) => (seen.push(input.caption ?? ""), answers[seen.length === 1 ? "01.jpg" : "02.jpg"]!),
      },
      dishes.dishes,
    );
    expect(seen).toEqual(["", "cena"]);
    // Real 01: 300 g, 234 + 198 = 432 kcal. Estimate: 230 g, 260 kcal (the sauce is not found).
    expect(result.ok && result.outcomes).toEqual([
      { photo: "01.jpg", kind: "meal", realGrams: 300, estimatedGrams: 230, realKcal: 432, estimatedKcal: 260, unresolvedItems: 1 },
      { photo: "02.jpg", kind: "other" },
    ]);
  });

  it("refuses to start, before any model call, when a weighed food is not in the food list", async () => {
    const parsed = parseBenchDishes({ dishes: [{ photo: "01.jpg", items: [{ name: "Quinoa", grams: 100 }] }] });
    if (!parsed.ok) throw new Error(parsed.detail);
    let calls = 0;
    const result = await runVisionBench(
      { lookup: lookupWith(), readPhoto: () => ({ data: new Uint8Array(), mediaType: "image/jpeg" }), analyze: async () => (calls++, { kind: "other", description: "" }) },
      parsed.dishes,
    );
    expect(result).toEqual({ ok: false, error: "01.jpg: no encuentro «Quinoa» en la lista de alimentos." });
    expect(calls).toBe(0);
  });

  it("keeps going when the model fails on one dish, and says so", async () => {
    if (!dishes.ok) throw new Error(dishes.detail);
    let n = 0;
    const result = await runVisionBench(
      {
        lookup: lookupWith(),
        readPhoto: () => ({ data: new Uint8Array(), mediaType: "image/jpeg" }),
        analyze: async () => {
          n += 1;
          if (n === 1) throw new Error("overloaded");
          return { kind: "label", description: "", label: { productName: "x", per100g: { kcal: 1, proteinG: 0, carbsG: 0, fatG: 0 } } };
        },
      },
      dishes.dishes,
    );
    expect(result.ok && result.failed).toEqual(["01.jpg: overloaded"]);
    expect(result.ok && result.outcomes).toEqual([{ photo: "02.jpg", kind: "label" }]);
  });

  it("refuses a dish file without dishes or with impossible grams", () => {
    expect(parseBenchDishes({ dishes: [] }).ok).toBe(false);
    expect(parseBenchDishes({ dishes: [{ photo: "a.jpg", items: [{ name: "Arroz", grams: 0 }] }] }).ok).toBe(false);
  });
});

describe("renderVisionBench", () => {
  it("writes one row per model with its errors, and one per dish", () => {
    const text = renderVisionBench([
      {
        model: "anthropic:modelo-a",
        outcomes: [{ photo: "01.jpg", kind: "meal", realGrams: 300, estimatedGrams: 330, realKcal: 432, estimatedKcal: 480, unresolvedItems: 0 }],
        failed: [],
      },
    ]);
    expect(text).toContain("| anthropic:modelo-a | 1/1 | 0 | 30 g (10 %) | +30 g | 48 kcal (11,1 %) | +48 kcal | 0 |");
    expect(text).toContain("| anthropic:modelo-a | 01.jpg | 300 | 330 | 432 | 480 |");
  });
});

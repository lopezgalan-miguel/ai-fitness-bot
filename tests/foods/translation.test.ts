import { beforeEach, describe, expect, it } from "vitest";
import { createTranslator } from "../../src/agents/translator/agent.ts";
import { createLookup } from "../../src/foods/lookup.ts";
import { translateCachedUsdaFoods } from "../../src/foods/translation.ts";
import { createUsdaClient } from "../../src/foods/usda.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { fakeFetch } from "../helpers/fake-fetch.ts";
import { scriptedModel, textResult } from "../helpers/mock-model.ts";

const USER_ID = 111111111;
const CHICKEN = "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw";
const CHICKEN_COOKED = "Chicken, broiler or fryers, breast, skinless, boneless, meat only, cooked, roasted";
const per100g = { kcal: 120, proteinG: 22.5, carbsG: 0, fatG: 2.62 };
const nutrients = [
  { nutrientNumber: "208", unitName: "KCAL", value: 120 },
  { nutrientNumber: "203", unitName: "G", value: 22.5 },
  { nutrientNumber: "204", unitName: "G", value: 2.62 },
  { nutrientNumber: "205", unitName: "G", value: 0 },
];
const usdaBody = {
  foods: [
    { fdcId: 171477, description: CHICKEN, foodNutrients: nutrients },
    { fdcId: 171140, description: CHICKEN_COOKED, foodNutrients: nutrients },
  ],
};

const json = (value: unknown) => textResult(JSON.stringify(value));
const failing = () => {
  const model = scriptedModel([]);
  model.doGenerate = async () => {
    throw new Error("overloaded");
  };
  return model;
};

let foods: FoodsRepo;
let net: ReturnType<typeof fakeFetch>;
let lines: string[];
const entries = () => lines.map((l) => JSON.parse(l));

// Searches only: reading the portions of a USDA food (its weight of one piece) is another request.
const searchCalls = () => net.calls.filter((call) => !/\/fdc\/v1\/food\//.test(call.url));

beforeEach(() => {
  foods = new FoodsRepo(openDatabase(":memory:"), USER_ID);
  net = fakeFetch([{ match: /nal\.usda\.gov/, body: usdaBody }]);
  lines = [];
});

const logger = () => createLogger("info", (line) => lines.push(line));
const lookupWith = (model: ReturnType<typeof scriptedModel>) =>
  createLookup({
    foods,
    usda: createUsdaClient({ apiKey: "k", fetch: net.fetch }),
    off: null,
    translator: createTranslator({ model, logger: logger() }),
    logger: logger(),
  });

describe("USDA names in Spanish", () => {
  it("translates the candidates of a USDA search in one call, stores the Spanish name and returns it", async () => {
    const model = scriptedModel([
      json({ names: [{ id: 1, name: "Pechuga de pollo cruda" }, { id: 2, name: "Pechuga de pollo asada" }] }),
    ]);
    const result = await lookupWith(model).lookup({ name: "pechuga de pollo", englishQuery: "chicken breast raw" });
    expect(result).toMatchObject({
      ok: true,
      from: "usda",
      candidates: [
        { ref: "usda:171477", name: "Pechuga de pollo cruda", sourceName: CHICKEN, per100g },
        { ref: "usda:171140", name: "Pechuga de pollo asada", sourceName: CHICKEN_COOKED },
      ],
    });
    expect(model.doGenerateCalls).toHaveLength(1);
    // Stored: later reads show the Spanish name, and the English one is kept to cite the source.
    expect(foods.getByRef("usda:171477")).toMatchObject({ name: "Pechuga de pollo cruda", sourceName: CHICKEN });
    // A repeated lookup reads the cache: no API call, no model call.
    const again = await lookupWith(model).lookup({ name: "pechuga de pollo", englishQuery: "chicken breast raw" });
    expect(again).toMatchObject({ from: "cache", candidates: [{ name: "Pechuga de pollo cruda" }, { name: "Pechuga de pollo asada" }] });
    expect(searchCalls()).toHaveLength(1);
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("translates a cached food that has no Spanish name yet the next time a search uses it", async () => {
    // A cache from before the translator: English names only.
    foods.saveUsda([{ fdcId: 171477, name: CHICKEN, per100g }]);
    foods.saveSearch("usda", "chicken breast raw", ["usda:171477"]);
    const model = scriptedModel([json({ names: [{ id: 1, name: "Pechuga de pollo cruda" }] })]);
    const result = await lookupWith(model).lookup({ name: "pollo", englishQuery: "chicken breast raw" });
    expect(result).toMatchObject({ from: "cache", candidates: [{ name: "Pechuga de pollo cruda" }] });
    expect(searchCalls()).toHaveLength(0);
    // Also through the Spanish name remembered for the search.
    foods.saveUsda([{ fdcId: 171140, name: CHICKEN_COOKED, per100g }]);
    foods.saveNameRefs("pollo asado", ["usda:171140"]);
    const model2 = scriptedModel([json({ names: [{ id: 1, name: "Pechuga de pollo asada" }] })]);
    expect(await lookupWith(model2).lookup({ name: "pollo asado" })).toMatchObject({ candidates: [{ name: "Pechuga de pollo asada" }] });
    expect(JSON.stringify(model2.doGenerateCalls[0]?.prompt)).toContain(CHICKEN_COOKED);
  });

  it("when the translation fails, the dietitian still gets the food, in English; it is logged and retried next time", async () => {
    const result = await lookupWith(failing()).lookup({ name: "pechuga de pollo", englishQuery: "chicken breast raw" });
    expect(result).toMatchObject({ ok: true, from: "usda", candidates: [{ ref: "usda:171477", name: CHICKEN, per100g }, { name: CHICKEN_COOKED }] });
    expect(entries()).toContainEqual(expect.objectContaining({ level: "warn", msg: "food_translation_failed", reason: "model", foods: 2 }));

    const model = scriptedModel([json({ names: [{ id: 1, name: "Pechuga de pollo cruda" }, { id: 2, name: "Pechuga de pollo asada" }] })]);
    const retried = await lookupWith(model).lookup({ name: "pechuga de pollo", englishQuery: "chicken breast raw" });
    expect(retried).toMatchObject({ from: "cache", candidates: [{ name: "Pechuga de pollo cruda" }, { name: "Pechuga de pollo asada" }] });
    expect(searchCalls()).toHaveLength(1);
  });

  it("an invalid answer or a missing name also falls back to English, and only what is missing is retried", async () => {
    await lookupWith(scriptedModel([textResult("no es JSON")])).lookup({ name: "pollo", englishQuery: "chicken breast" });
    expect(entries()).toContainEqual(expect.objectContaining({ msg: "food_translation_failed", reason: "model" }));
    expect(foods.getByRef("usda:171477")).toMatchObject({ name: CHICKEN });

    lines.length = 0;
    const partial = scriptedModel([json({ names: [{ id: 1, name: "Pechuga de pollo cruda" }] })]);
    const result = await lookupWith(partial).lookup({ name: "pollo", englishQuery: "chicken breast" });
    expect(result).toMatchObject({ candidates: [{ name: "Pechuga de pollo cruda" }, { name: CHICKEN_COOKED }] });
    expect(entries()).toContainEqual(expect.objectContaining({ msg: "food_translation_failed", reason: "missing", foods: 1 }));

    const rest = scriptedModel([json({ names: [{ id: 1, name: "Pechuga de pollo asada" }] })]);
    await lookupWith(rest).lookup({ name: "pollo", englishQuery: "chicken breast" });
    const request = JSON.stringify(rest.doGenerateCalls[0]?.prompt.filter((m) => m.role === "user"));
    expect(request).toContain(CHICKEN_COOKED);
    expect(request).not.toContain("meat only, raw");
    expect(foods.getByRef("usda:171140")).toMatchObject({ name: "Pechuga de pollo asada" });
  });

  it("works without a translator: names stay in English", async () => {
    const lookup = createLookup({ foods, usda: createUsdaClient({ apiKey: "k", fetch: net.fetch }), off: null, logger: logger() });
    expect(await lookup.lookup({ name: "pollo", englishQuery: "chicken breast" })).toMatchObject({
      candidates: [{ name: CHICKEN, sourceName: CHICKEN }, { name: CHICKEN_COOKED }],
    });
  });

  it("a food fetched again from USDA keeps its Spanish name", () => {
    foods.saveUsda([{ fdcId: 171477, name: CHICKEN, per100g }]);
    foods.saveUsdaSpanishNames([{ fdcId: 171477, nameEs: "Pechuga de pollo cruda" }]);
    foods.saveUsda([{ fdcId: 171477, name: CHICKEN, per100g: { ...per100g, kcal: 121 } }]);
    expect(foods.getByRef("usda:171477")).toMatchObject({ name: "Pechuga de pollo cruda", per100g: { kcal: 121 } });
  });
});

describe("background translation of the USDA cache at start", () => {
  it("translates every cached USDA food without a Spanish name, in batches, and logs it", async () => {
    foods.saveUsda([
      { fdcId: 1, name: "Rice, white, raw", per100g },
      { fdcId: 2, name: "Lentils, mature seeds, cooked, boiled, without salt", per100g },
      { fdcId: 3, name: "Yogurt, Greek, plain, nonfat", per100g },
      { fdcId: 4, name: "Oil, olive, salad or cooking", per100g },
    ]);
    foods.saveUsdaSpanishNames([{ fdcId: 4, nameEs: "Aceite de oliva" }]);
    const model = scriptedModel([
      json({ names: [{ id: 1, name: "Arroz blanco crudo" }, { id: 2, name: "Lentejas cocidas" }] }),
      json({ names: [{ id: 1, name: "Yogur griego natural desnatado" }] }),
    ]);
    const running = translateCachedUsdaFoods({ foods, translator: createTranslator({ model, logger: logger() }), logger: logger() }, 2);
    expect(running).toBeInstanceOf(Promise);
    expect(await running).toEqual({ pending: 3, translated: 3 });
    expect(model.doGenerateCalls).toHaveLength(2);
    expect([1, 2, 3, 4].map((id) => foods.getByRef(`usda:${id}`)?.name)).toEqual([
      "Arroz blanco crudo",
      "Lentejas cocidas",
      "Yogur griego natural desnatado",
      "Aceite de oliva",
    ]);
    expect(entries()).toContainEqual(expect.objectContaining({ level: "info", msg: "food_translation_backfill", pending: 3, translated: 3 }));
  });

  it("never throws: a failed batch keeps English, is logged, and the next batches go on", async () => {
    foods.saveUsda([
      { fdcId: 1, name: "Rice, white, raw", per100g },
      { fdcId: 2, name: "Lentils, mature seeds, cooked, boiled, without salt", per100g },
    ]);
    let calls = 0;
    const model = scriptedModel([]);
    model.doGenerate = async () => {
      calls++;
      if (calls === 1) throw new Error("overloaded");
      return json({ names: [{ id: 1, name: "Lentejas cocidas" }] });
    };
    const result = await translateCachedUsdaFoods({ foods, translator: createTranslator({ model, logger: logger() }), logger: logger() }, 1);
    expect(result).toEqual({ pending: 2, translated: 1 });
    expect(foods.getByRef("usda:1")?.name).toBe("Rice, white, raw");
    expect(foods.getByRef("usda:2")?.name).toBe("Lentejas cocidas");
    expect(entries()).toContainEqual(expect.objectContaining({ msg: "food_translation_failed", reason: "model" }));
  });

  it("does nothing, and calls no model, when everything is translated", async () => {
    const model = scriptedModel([]);
    expect(await translateCachedUsdaFoods({ foods, translator: createTranslator({ model, logger: logger() }), logger: logger() })).toEqual({
      pending: 0,
      translated: 0,
    });
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});

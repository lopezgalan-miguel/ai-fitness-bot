import { beforeEach, describe, expect, it } from "vitest";
import { createLookup } from "../../src/foods/lookup.ts";
import { fillCachedUsdaUnitWeights } from "../../src/foods/units.ts";
import { createUsdaClient } from "../../src/foods/usda.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { fakeFetch, type Route } from "../helpers/fake-fetch.ts";

const USER_ID = 111111111;
const per100g = { kcal: 143, proteinG: 12.6, carbsG: 0.7, fatG: 9.5 };
const nutrients = [
  { nutrientNumber: "208", unitName: "KCAL", value: 143 },
  { nutrientNumber: "203", unitName: "G", value: 12.6 },
  { nutrientNumber: "204", unitName: "G", value: 9.5 },
  { nutrientNumber: "205", unitName: "G", value: 0.7 },
];
const search = { foods: [{ fdcId: 171287, description: "Egg, whole, raw, fresh", foodNutrients: nutrients }] };
const egg = {
  fdcId: 171287,
  description: "Egg, whole, raw, fresh",
  foodPortions: [
    { amount: 1, modifier: "large", gramWeight: 50 },
    { amount: 1, modifier: "medium", gramWeight: 44 },
  ],
};

let foods: FoodsRepo;
let lines: string[];
const logger = () => createLogger("info", (line) => lines.push(line));
const events = () => lines.map((l) => JSON.parse(l).msg);

beforeEach(() => {
  foods = new FoodsRepo(openDatabase(":memory:"), USER_ID);
  lines = [];
});

const lookupWith = (routes: Route[]) => {
  const net = fakeFetch(routes);
  return { net, lookup: createLookup({ foods, usda: createUsdaClient({ apiKey: "k", fetch: net.fetch }), off: null, logger: logger() }) };
};

describe("USDA foods counted by pieces", () => {
  it("gives a USDA candidate the weight of one piece from its portions, once", async () => {
    const { net, lookup } = lookupWith([
      { match: /foods\/search/, body: search },
      { match: /\/food\/171287/, body: egg },
    ]);
    const result = await lookup.lookup({ name: "huevo", englishQuery: "egg whole raw" });
    expect(result).toMatchObject({ ok: true, from: "usda", candidates: [{ ref: "usda:171287", unitWeightG: 44 }] });
    await lookup.lookup({ name: "huevo" });
    expect(net.calls.filter((c) => /\/food\/171287/.test(c.url))).toHaveLength(1);
    expect(foods.usdaWithoutUnitCheck()).toEqual([]);
  });

  it("when the portions cannot be read, the food still comes back, in grams, and is tried again next time", async () => {
    const { lookup } = lookupWith([
      { match: /foods\/search/, body: search },
      { match: /\/food\//, status: 500, body: {} },
    ]);
    const result = await lookup.lookup({ name: "huevo", englishQuery: "egg whole raw" });
    expect(result).toMatchObject({ ok: true, candidates: [{ ref: "usda:171287", per100g, unitWeightG: null }] });
    expect(foods.usdaWithoutUnitCheck()).toEqual([171287]);
    expect(events()).toContain("food_units_failed");
  });

  it("at start, checks every cached USDA food whose portions were never read", async () => {
    foods.saveUsda([{ fdcId: 171287, name: "Egg, whole, raw, fresh", per100g }]);
    const net = fakeFetch([{ match: /\/food\/171287/, body: egg }]);
    const usda = createUsdaClient({ apiKey: "k", fetch: net.fetch });
    expect(await fillCachedUsdaUnitWeights({ foods, usda, logger: logger() })).toEqual({ pending: 1, checked: 1 });
    expect(foods.getByRef("usda:171287")?.unitWeightG).toBe(44);
    expect(await fillCachedUsdaUnitWeights({ foods, usda, logger: logger() })).toEqual({ pending: 0, checked: 0 });
  });
});

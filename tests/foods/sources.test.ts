import { describe, expect, it } from "vitest";
import { createOffClient } from "../../src/foods/off.ts";
import { SlidingWindowLimiter } from "../../src/foods/rate-limit.ts";
import { createUsdaClient } from "../../src/foods/usda.ts";
import { fakeFetch } from "../helpers/fake-fetch.ts";

const usdaBody = {
  totalHits: 2,
  foods: [
    {
      fdcId: 171477,
      description: "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw",
      dataType: "SR Legacy",
      // Legacy field names, as the live API has returned them.
      foodNutrients: [
        { nutrientId: 1008, nutrientNumber: "208", nutrientName: "Energy", unitName: "KCAL", value: 120 },
        { nutrientId: 1003, nutrientNumber: "203", nutrientName: "Protein", unitName: "G", value: 22.5 },
        { nutrientId: 1004, nutrientNumber: "204", nutrientName: "Total lipid (fat)", unitName: "G", value: 2.62 },
        { nutrientId: 1005, nutrientNumber: "205", nutrientName: "Carbohydrate, by difference", unitName: "G", value: 0 },
      ],
    },
    {
      fdcId: 999,
      description: "Rice, white, raw",
      dataType: "Foundation",
      // Field names from the OpenAPI spec; energy only as Atwater general factors (957).
      foodNutrients: [
        { number: 957, name: "Energy (Atwater General Factors)", unitName: "KCAL", amount: 360 },
        { number: 203, name: "Protein", unitName: "G", amount: 6.5 },
        { number: 204, name: "Total lipid (fat)", unitName: "G", amount: 0.5 },
        { number: 205, name: "Carbohydrate, by difference", unitName: "G", amount: 80 },
      ],
    },
    { fdcId: 1, description: "No energy", dataType: "Foundation", foodNutrients: [] },
  ],
};

describe("SlidingWindowLimiter", () => {
  it("allows max calls per window", () => {
    let t = 0;
    const limiter = new SlidingWindowLimiter(2, 60_000, () => t);
    expect([limiter.tryTake(), limiter.tryTake(), limiter.tryTake()]).toEqual([true, true, false]);
    t = 60_001;
    expect(limiter.tryTake()).toBe(true);
  });
});

describe("USDA client", () => {
  it("searches generic foods with the key and reads both nutrient formats per 100 g", async () => {
    const { fetch, calls } = fakeFetch([{ match: /foods\/search/, body: usdaBody }]);
    const usda = createUsdaClient({ apiKey: "test-key", fetch });
    const result = await usda.search("chicken rice raw");
    expect(calls[0]?.url).toMatch(/^https:\/\/api\.nal\.usda\.gov\/fdc\/v1\/foods\/search\?/);
    expect(calls[0]?.url).toContain("query=chicken+rice+raw");
    expect(calls[0]?.url).toContain("api_key=test-key");
    expect(new URL(calls[0]!.url).searchParams.get("dataType")).toBe("Foundation,SR Legacy");
    expect(result).toEqual({
      ok: true,
      foods: [
        { fdcId: 171477, name: "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw", per100g: { kcal: 120, proteinG: 22.5, carbsG: 0, fatG: 2.62 } },
        { fdcId: 999, name: "Rice, white, raw", per100g: { kcal: 360, proteinG: 6.5, carbsG: 80, fatG: 0.5 } },
      ],
    });
  });

  it("turns HTTP errors, network errors and its own rate limit into errors as data", async () => {
    const down = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, status: 429, body: {} }]).fetch });
    expect(await down.search("rice")).toMatchObject({ ok: false, error: expect.stringMatching(/USDA/) });
    const broken = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, error: new Error("ECONNRESET") }]).fetch });
    expect(await broken.search("rice")).toMatchObject({ ok: false });
    const limited = createUsdaClient({
      apiKey: "k",
      fetch: fakeFetch([{ match: /./, body: usdaBody }]).fetch,
      limiter: new SlidingWindowLimiter(0, 1000),
    });
    expect(await limited.search("rice")).toMatchObject({ ok: false, error: expect.stringMatching(/límite/) });
  });
});

describe("USDA search relevance", () => {
  // USDA matches any word of the query, so "roasted cooked" alone fills the first page.
  const named = (...names: string[]) => ({
    foods: names.map((description, i) => ({ fdcId: i + 1, description, foodNutrients: [{ nutrientNumber: "208", unitName: "KCAL", value: 100 }] })),
  });
  const namesOf = async (query: string, routes: Parameters<typeof fakeFetch>[0]) => {
    const net = fakeFetch(routes);
    const result = await createUsdaClient({ apiKey: "k", fetch: net.fetch }).search(query);
    return { names: result.ok ? result.foods.map((f) => f.name) : result.error, queries: net.calls.map((c) => new URL(c.url).searchParams.get("query")) };
  };

  it("never answers with foods that only share the cooking method: it searches again without it", async () => {
    const found = await namesOf("potatoes roasted cooked", [
      { match: /query=potatoes\+roasted\+cooked/, body: named("Chicken, roasting, meat and skin, cooked, roasted", "Mutton, cooked, roasted (Navajo)") },
      { match: /query=potatoes\+cooked/, body: named("Potatoes, boiled, cooked in skin, flesh, without salt", "Rice, white, cooked") },
    ]);
    expect(found).toEqual({ names: ["Potatoes, boiled, cooked in skin, flesh, without salt"], queries: ["potatoes roasted cooked", "potatoes cooked"] });
  });

  it("puts first the foods that match more words of the food, and then those that are that food", async () => {
    const soup = [{ match: /./, body: named("Soup, black bean, canned", "Olives, pickled, green", "Olives, black, ripe") }];
    expect((await namesOf("olives black canned", soup)).names).toEqual(["Olives, black, ripe", "Olives, pickled, green", "Soup, black bean, canned"]);
    // Cherries and tomatoes tie: both stay, for the dietitian to choose.
    const cherry = [{ match: /./, body: named(...[1, 2, 3].map((n) => `Pie, cherry ${n}`), "Cherries, sweet, raw", "Tomatoes, grape, raw", "Tomatoes, red, raw") }];
    expect((await namesOf("cherry tomatoes raw", cherry)).names.slice(0, 3)).toEqual(["Cherries, sweet, raw", "Tomatoes, grape, raw", "Tomatoes, red, raw"]);
  });

  it("matches singular and plural, and keeps USDA's order and five candidates at most", async () => {
    const many = [{ match: /./, body: named("Strawberries, raw", ...[1, 2, 3, 4, 5].map((n) => `Strawberries, kind ${n}, raw`)) }];
    const found = await namesOf("strawberry raw", many);
    expect(found.names).toEqual(["Strawberries, raw", ...[1, 2, 3, 4].map((n) => `Strawberries, kind ${n}, raw`)]);
    expect(found.queries).toHaveLength(1);
  });

  it("finds nothing rather than another food", async () => {
    expect((await namesOf("potato raw", [{ match: /./, body: named("Asparagus, green, raw") }])).names).toEqual([]);
  });
});

describe("USDA portions: the weight of one piece", () => {
  const portion = (modifier: string, gramWeight: number, amount = 1) => ({ amount, modifier, gramWeight, measureUnit: { name: "undetermined" } });
  const food = (portions: unknown[]) => ({ fdcId: 171287, description: "Egg, whole, raw, fresh", foodPortions: portions });

  it("reads the food's portions and takes a medium piece", async () => {
    const egg = food([portion("cup (4.86 large eggs)", 243), portion("large", 50), portion("medium", 44), portion("extra large", 56)]);
    const { fetch, calls } = fakeFetch([{ match: /\/food\/171287/, body: egg }]);
    const usda = createUsdaClient({ apiKey: "test-key", fetch });
    expect(await usda.unitWeight(171287)).toEqual({ ok: true, unitWeightG: 44 });
    expect(calls[0]?.url).toMatch(/^https:\/\/api\.nal\.usda\.gov\/fdc\/v1\/food\/171287\?/);
    expect(calls[0]?.url).toContain("api_key=test-key");
  });

  it("takes a sized piece described with the food's name, a large one without a medium, and ignores cups, ounces and servings", async () => {
    const answer = async (portions: unknown[]) =>
      createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, body: food(portions) }]).fetch }).unitWeight(171287);
    expect(await answer([portion("croissant, mini", 28), portion("croissant, medium", 57), portion("oz", 28.35)])).toEqual({ ok: true, unitWeightG: 57 });
    expect(await answer([portion('extra large (9" or longer)', 152), portion('large (8" to 8-7/8" long)', 136), portion("NLEA serving", 126)])).toEqual({
      ok: true,
      unitWeightG: 136,
    });
    expect(await answer([portion("cup", 158), portion("oz", 28.35), portion("NLEA serving", 140), portion("medium", 120, 0.5)])).toEqual({
      ok: true,
      unitWeightG: null,
    });
    expect(await answer([])).toEqual({ ok: true, unitWeightG: null });
  });

  it("turns errors into data, as the search does", async () => {
    const down = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, status: 500, body: {} }]).fetch });
    expect(await down.unitWeight(1)).toMatchObject({ ok: false, error: expect.stringMatching(/USDA/) });
  });
});

describe("USDA food by id: values, name and piece in one request", () => {
  // The food endpoint nests the nutrient number: { nutrient: { number }, amount }.
  const detail = (fdcId: number, description: string, nutrients: [string, number, string][], portions: unknown[] = []) => ({
    fdcId,
    description,
    dataType: "SR Legacy",
    foodNutrients: nutrients.map(([number, amount, unitName]) => ({ type: "FoodNutrient", nutrient: { number, unitName }, amount })),
    foodPortions: portions,
  });

  it("reads the description, the values per 100 g and the weight of one piece", async () => {
    const egg = detail(
      171287,
      "Egg, whole, raw, fresh",
      [["208", 143, "kcal"], ["203", 12.6, "g"], ["204", 9.51, "g"], ["205", 0.72, "g"]],
      [{ amount: 1, modifier: "large", gramWeight: 50 }, { amount: 1, modifier: "medium", gramWeight: 44 }],
    );
    const { fetch, calls } = fakeFetch([{ match: /\/food\/171287/, body: egg }]);
    expect(await createUsdaClient({ apiKey: "test-key", fetch }).food(171287)).toEqual({
      ok: true,
      food: { fdcId: 171287, name: "Egg, whole, raw, fresh", per100g: { kcal: 143, proteinG: 12.6, carbsG: 0.72, fatG: 9.51 }, unitWeightG: 44 },
    });
    expect(calls).toHaveLength(1);
  });

  it("takes the Atwater energy of a Foundation food and skips energy in kJ", async () => {
    const oats = detail(2346396, "Oats, whole grain, rolled, old fashioned", [
      ["208", 1600, "kJ"],
      ["957", 381.6, "kcal"],
      ["203", 13.5, "g"],
      ["204", 5.89, "g"],
      ["205", 68.7, "g"],
    ]);
    const usda = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, body: oats }]).fetch });
    expect(await usda.food(2346396)).toMatchObject({ ok: true, food: { per100g: { kcal: 381.6 }, unitWeightG: null } });
  });

  it("turns a food without energy and HTTP errors into errors as data", async () => {
    const empty = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, body: detail(1, "No energy", []) }]).fetch });
    expect(await empty.food(1)).toMatchObject({ ok: false, error: expect.stringMatching(/USDA/) });
    const down = createUsdaClient({ apiKey: "k", fetch: fakeFetch([{ match: /./, status: 500, body: {} }]).fetch });
    expect(await down.food(1)).toMatchObject({ ok: false, error: expect.stringMatching(/USDA/) });
  });
});

describe("Open Food Facts client", () => {
  const product = {
    code: "3017624010701",
    status: 1,
    status_verbose: "product found",
    product: {
      product_name: "Crema de cacao",
      product_quantity: 400,
      product_quantity_unit: "g",
      nutriments: { "energy-kcal_100g": 539, proteins_100g: 6.3, carbohydrates_100g: 57.5, fat_100g: 30.9 },
    },
  };

  it("reads a product by barcode with its own User-Agent", async () => {
    const { fetch, calls } = fakeFetch([{ match: /api\/v2\/product\/3017624010701/, body: product }]);
    const off = createOffClient({ userAgent: "TestApp/1.0 (test@example.com)", fetch });
    expect(await off.product("3017624010701")).toEqual({
      ok: true,
      food: { barcode: "3017624010701", name: "Crema de cacao", quantityG: 400, per100g: { kcal: 539, proteinG: 6.3, carbsG: 57.5, fatG: 30.9 } },
    });
    expect(calls[0]?.headers["user-agent"]).toBe("TestApp/1.0 (test@example.com)");
    expect(calls[0]?.url).toMatch(/^https:\/\/world\.openfoodfacts\.org\/api\/v2\/product\/3017624010701\?fields=/);
  });

  it("uses the product's Spanish name when it has one: it needs no translation", async () => {
    const spanish = { ...product, product: { ...product.product, product_name: "Hazelnut spread", product_name_es: "Crema de cacao y avellanas" } };
    const { fetch, calls } = fakeFetch([{ match: /product\/3017624010701/, body: spanish }]);
    const result = await createOffClient({ userAgent: "T/1", fetch }).product("3017624010701");
    expect(result).toMatchObject({ ok: true, food: { name: "Crema de cacao y avellanas" } });
    expect(new URL(calls[0]!.url).searchParams.get("fields")).toContain("product_name_es");
  });

  it("returns null for an unknown product or one without nutrition data", async () => {
    const off = createOffClient({
      userAgent: "T/1",
      fetch: fakeFetch([
        { match: /product\/111/, body: { status: 0, status_verbose: "product not found" } },
        { match: /product\/222/, body: { status: 1, product: { product_name: "x", nutriments: {} } } },
      ]).fetch,
    });
    expect(await off.product("111")).toEqual({ ok: true, food: null });
    expect(await off.product("222")).toEqual({ ok: true, food: null });
  });

  it("treats impossible values (kJ stored as kcal, typos) as no data", async () => {
    const off = createOffClient({
      userAgent: "T/1",
      fetch: fakeFetch([
        { match: /product\/333/, body: { status: 1, product: { product_name: "x", nutriments: { "energy-kcal_100g": 2250, proteins_100g: 6, carbohydrates_100g: 57, fat_100g: 31 } } } },
      ]).fetch,
    });
    expect(await off.product("333")).toEqual({ ok: true, food: null });
    const usda = createUsdaClient({
      apiKey: "k",
      fetch: fakeFetch([{ match: /./, body: { foods: [{ fdcId: 5, description: "Bad", foodNutrients: [{ nutrientNumber: "208", value: 1500 }] }] } }]).fetch,
    });
    expect(await usda.search("bad")).toEqual({ ok: true, foods: [] });
  });
});

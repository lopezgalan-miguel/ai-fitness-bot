import { beforeEach, describe, expect, it } from "vitest";
import { createLookup } from "../../src/foods/lookup.ts";
import { createOffClient } from "../../src/foods/off.ts";
import { createUsdaClient } from "../../src/foods/usda.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { fakeFetch } from "../helpers/fake-fetch.ts";

const USER_ID = 111111111;
const nutrients = (kcal: number) => [
  { nutrientNumber: "208", unitName: "KCAL", value: kcal },
  { nutrientNumber: "203", unitName: "G", value: 20 },
  { nutrientNumber: "204", unitName: "G", value: 5 },
  { nutrientNumber: "205", unitName: "G", value: 1 },
];
const usdaBody = { foods: [{ fdcId: 42, description: "Turkey, breast, raw", foodNutrients: nutrients(114) }] };
const offBody = {
  status: 1,
  product: { product_name: "Yogur natural", nutriments: { "energy-kcal_100g": 60, proteins_100g: 4, carbohydrates_100g: 5, fat_100g: 3 } },
};

let foods: FoodsRepo;
let net: ReturnType<typeof fakeFetch>;
const logger = createLogger("error", () => {});

// Searches only: reading the portions of a USDA food (its weight of one piece) is another request.
const searchCalls = () => net.calls.filter((call) => !/\/fdc\/v1\/food\//.test(call.url));

beforeEach(() => {
  foods = new FoodsRepo(openDatabase(":memory:"), USER_ID);
  net = fakeFetch([
    { match: /nal\.usda\.gov/, body: usdaBody },
    { match: /openfoodfacts/, body: offBody },
  ]);
});

const lookupWith = (opts: { usda?: boolean; off?: boolean } = {}) =>
  createLookup({
    foods,
    usda: opts.usda === false ? null : createUsdaClient({ apiKey: "k", fetch: net.fetch }),
    off: opts.off === false ? null : createOffClient({ userAgent: "T/1", fetch: net.fetch }),
    logger,
  });

describe("lookup_food order", () => {
  it("prefers the author's own food over every other source", async () => {
    foods.upsertSeed([{ name: "Pechuga de pavo", aliases: ["pavo"], per100g: { kcal: 105, proteinG: 24, carbsG: 0, fatG: 1 } }]);
    const result = await lookupWith().lookup({ name: "pavo", englishQuery: "turkey breast raw" });
    expect(result).toMatchObject({ ok: true, from: "own", candidates: [{ name: "Pechuga de pavo" }] });
    expect(searchCalls()).toHaveLength(0);
  });

  it("resolves a repeated food from the cache without calling the API again", async () => {
    const lookup = lookupWith();
    const first = await lookup.lookup({ name: "pavo", englishQuery: "turkey breast raw" });
    const second = await lookup.lookup({ name: "pavo", englishQuery: "Turkey  breast raw" });
    expect(first).toMatchObject({ ok: true, from: "usda", candidates: [{ ref: "usda:42", per100g: { kcal: 114 } }] });
    expect(second).toMatchObject({ ok: true, from: "cache", candidates: [{ ref: "usda:42" }] });
    expect(searchCalls()).toHaveLength(1);
  });

  it("remembers the Spanish name: another English wording later does not call the API again", async () => {
    await lookupWith().lookup({ name: "pechuga de pavo", englishQuery: "turkey breast raw" });
    // After a restart, and with the model translating it differently.
    const again = await lookupWith().lookup({ name: "Pechuga de  PAVO", englishQuery: "raw turkey breast" });
    expect(again).toMatchObject({ ok: true, from: "cache", candidates: [{ ref: "usda:42", per100g: { kcal: 114 } }] });
    expect(searchCalls()).toHaveLength(1);
  });

  it("also remembers the Spanish name of a search already cached under its English wording", async () => {
    await lookupWith().lookup({ name: "pavo", englishQuery: "turkey breast raw" });
    await lookupWith().lookup({ name: "pechuga de pavo", englishQuery: "turkey breast raw" });
    expect(await lookupWith().lookup({ name: "pechuga de pavo", englishQuery: "breast of turkey" })).toMatchObject({ from: "cache" });
    expect(searchCalls()).toHaveLength(1);
  });

  it("does not remember a name that found nothing, so another wording can still find it", async () => {
    net = fakeFetch([{ match: /nal\.usda\.gov/, body: { foods: [] } }]);
    await lookupWith().lookup({ name: "pavo", englishQuery: "turky" });
    await lookupWith().lookup({ name: "pavo", englishQuery: "turkey breast raw" });
    expect(searchCalls()).toHaveLength(2);
  });

  it("does not repeat a search that already found nothing", async () => {
    net = fakeFetch([{ match: /nal\.usda\.gov/, body: { foods: [] } }]);
    await lookupWith().lookup({ name: "quinoa", englishQuery: "quinoa cooked" });
    const again = await lookupWith().lookup({ name: "quinoa", englishQuery: "quinoa cooked" });
    expect(again).toMatchObject({ ok: true, candidates: [], note: expect.stringMatching(/add_food/) });
    expect(searchCalls()).toHaveLength(1);
  });

  it("a food the user dictates later wins over the remembered name", async () => {
    await lookupWith().lookup({ name: "pechuga de pavo", englishQuery: "turkey breast raw" });
    foods.saveOwn({ name: "Pechuga de pavo", per100g: { kcal: 104, proteinG: 24, carbsG: 0, fatG: 1 }, origin: "user" });
    expect(await lookupWith().lookup({ name: "pechuga de pavo" })).toMatchObject({ from: "own", candidates: [{ per100g: { kcal: 104 } }] });
  });

  it("looks up packaged products by barcode, also cached", async () => {
    const lookup = lookupWith();
    expect(await lookup.lookup({ name: "yogur", barcode: "8410000000001" })).toMatchObject({
      ok: true,
      from: "off",
      candidates: [{ ref: "off:8410000000001", name: "Yogur natural" }],
    });
    expect(await lookup.lookup({ name: "yogur", barcode: "8410000000001" })).toMatchObject({ from: "cache" });
    expect(searchCalls()).toHaveLength(1);
  });

  it("says what to do when nothing is found or a source is not configured", async () => {
    const result = await lookupWith({ usda: false }).lookup({ name: "quinoa", englishQuery: "quinoa cooked" });
    expect(result).toMatchObject({ ok: true, candidates: [], note: expect.stringMatching(/add_food/) });
  });

  it("does not break the turn when the API fails", async () => {
    net = fakeFetch([{ match: /./, error: new Error("ETIMEDOUT") }]);
    const result = await lookupWith().lookup({ name: "quinoa", englishQuery: "quinoa cooked" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/USDA/) });
  });
});

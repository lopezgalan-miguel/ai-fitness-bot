import { describe, expect, it } from "vitest";
import type { Food } from "../../src/domain/foods.ts";
import { createOpenPricesSource, createPriceResolver } from "../../src/foods/prices.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodPricesRepo } from "../../src/storage/repos/food-prices-repo.ts";
import { PricesRepo } from "../../src/storage/repos/prices-repo.ts";
import { fakeFetch } from "../helpers/fake-fetch.ts";
import { SlidingWindowLimiter } from "../../src/foods/rate-limit.ts";

const base: Food = {
  ref: "own:1",
  source: "own",
  name: "Plátano",
  aliases: [],
  per100g: { kcal: 90, proteinG: 1, carbsG: 20, fatG: 0.3 },
  pricePerKg: null,
  exchangeGroup: "fruta",
  foodGroup: null,
  foodFamily: null,
  shopSection: "Frutería",
  rawFood: null,
  openPricesCategory: "en:bananas",
  origin: "seed",
  barcode: null,
  quantityG: null,
  sourceName: null,
  sourceUrl: null,
  unitWeightG: null,
};

const categoryPrices = {
  items: [
    { price: 1.8, currency: "EUR", price_per: "KILOGRAM", type: "CATEGORY" },
    { price: 2.2, currency: "EUR", price_per: "KILOGRAM", type: "CATEGORY" },
    { price: 1.6, currency: "EUR", price_per: "KILOGRAM", type: "CATEGORY" },
    { price: 0.3, currency: "EUR", price_per: "UNIT", type: "CATEGORY" },
  ],
  total: 4,
  page: 1,
  pages: 1,
  size: 20,
};
const productPrices = {
  items: [
    { price: 3.2, currency: "EUR", type: "PRODUCT", product: { product_quantity: 400, product_quantity_unit: "g" } },
    { price: 3.6, currency: "EUR", type: "PRODUCT", product: { product_quantity: 400, product_quantity_unit: "g" } },
  ],
};

describe("Open Prices", () => {
  it("takes the median price per kilo of a category in euros, ignoring per-unit prices", async () => {
    const { fetch, calls } = fakeFetch([{ match: /prices\.openfoodfacts\.org/, body: categoryPrices }]);
    const source = createOpenPricesSource({ userAgent: "T/1", fetch });
    expect(await source.pricePerKg(base)).toEqual({ pricePerKg: 1.8, samples: 3 });
    const url = new URL(calls[0]!.url);
    expect(url.pathname).toBe("/api/v1/prices");
    expect(url.searchParams.get("category_tag")).toBe("en:bananas");
    expect(url.searchParams.get("currency")).toBe("EUR");
  });

  it("turns product prices into a price per kilo with the product quantity: 3.2 / 0.4 = 8, 3.6 / 0.4 = 9 → 8.5", async () => {
    const { fetch, calls } = fakeFetch([{ match: /product_code=8410000000001/, body: productPrices }]);
    const source = createOpenPricesSource({ userAgent: "T/1", fetch });
    const product = { ...base, ref: "off:8410000000001" as const, source: "off" as const, openPricesCategory: null, barcode: "8410000000001" };
    expect(await source.pricePerKg(product)).toEqual({ pricePerKg: 8.5, samples: 2 });
    expect(calls).toHaveLength(1);
  });

  it("returns null when there is nothing to ask for", async () => {
    const source = createOpenPricesSource({ userAgent: "T/1", fetch: fakeFetch([]).fetch });
    expect(await source.pricePerKg({ ...base, openPricesCategory: null })).toBeNull();
  });
});

describe("price resolver", () => {
  it("uses the author's price first, then the cache, then Open Prices, and remembers the answer", async () => {
    const { fetch, calls } = fakeFetch([{ match: /prices/, body: categoryPrices }]);
    const resolver = createPriceResolver({
      prices: new PricesRepo(openDatabase(":memory:"), 111111111),
      saved: null,
      source: createOpenPricesSource({ userAgent: "T/1", fetch }),
    });
    expect(await resolver.priceOf({ ...base, pricePerKg: 2.5 })).toEqual({ pricePerKg: 2.5, from: "own" });
    expect(await resolver.priceOf(base)).toEqual({ pricePerKg: 1.8, from: "open-prices" });
    expect(await resolver.priceOf(base)).toEqual({ pricePerKg: 1.8, from: "cache" });
    expect(calls).toHaveLength(1);
  });

  it("does not remember a failure or a rate-limit refusal as 'no price'; it does remember a real empty answer", async () => {
    const repo = new PricesRepo(openDatabase(":memory:"), 111111111);
    let net = fakeFetch([{ match: /prices/, status: 503, body: {} }]);
    let source = createOpenPricesSource({ userAgent: "T/1", fetch: (...a) => net.fetch(...a) });
    const resolver = createPriceResolver({ prices: repo, saved: null, source });
    expect(await resolver.priceOf(base)).toBeNull();
    net = fakeFetch([{ match: /prices/, body: categoryPrices }]);
    expect(await resolver.priceOf(base)).toEqual({ pricePerKg: 1.8, from: "open-prices" });

    const limitedRepo = new PricesRepo(openDatabase(":memory:"), 111111111);
    const limited = createPriceResolver({
      prices: limitedRepo,
      saved: null,
      source: createOpenPricesSource({ userAgent: "T/1", fetch: fakeFetch([{ match: /prices/, body: categoryPrices }]).fetch, limiter: new SlidingWindowLimiter(0, 60_000) }),
    });
    expect(await limited.priceOf(base)).toBeNull();
    expect(limitedRepo.get("category:en:bananas", 30)).toBeUndefined();

    const emptyRepo = new PricesRepo(openDatabase(":memory:"), 111111111);
    source = createOpenPricesSource({ userAgent: "T/1", fetch: fakeFetch([{ match: /prices/, body: { items: [] } }]).fetch });
    await createPriceResolver({ prices: emptyRepo, saved: null, source }).priceOf(base);
    expect(emptyRepo.get("category:en:bananas", 30)).toEqual({ pricePerKg: null, samples: 0 });
  });

  it("puts the price the user corrected first and the web price last, also when Open Prices fails", async () => {
    const db = openDatabase(":memory:");
    const saved = new FoodPricesRepo(db, 111111111);
    let net = fakeFetch([{ match: /prices/, status: 503, body: {} }]);
    const source = createOpenPricesSource({ userAgent: "T/1", fetch: (...a) => net.fetch(...a) });
    const resolver = createPriceResolver({ prices: new PricesRepo(db, 111111111), saved, source });
    const web = { pricePerKg: 3.9, from: "web", sourceUrl: "https://ejemplo.es/platano" };
    saved.saveWeb(base.ref, 3.9, web.sourceUrl);

    expect(await resolver.priceOf(base)).toEqual(web);
    expect(await resolver.priceOf({ ...base, openPricesCategory: null })).toEqual(web);
    expect(await resolver.priceOf({ ...base, pricePerKg: 2.5 })).toEqual({ pricePerKg: 2.5, from: "own" });
    net = fakeFetch([{ match: /prices/, body: categoryPrices }]);
    expect(await resolver.priceOf(base)).toEqual({ pricePerKg: 1.8, from: "open-prices" });
    saved.saveUser(base.ref, 2.1);
    expect(await resolver.priceOf({ ...base, pricePerKg: 2.5 })).toEqual({ pricePerKg: 2.1, from: "user" });
  });

  it("answers null without a source", async () => {
    const resolver = createPriceResolver({ prices: new PricesRepo(openDatabase(":memory:"), 111111111), saved: null, source: null });
    expect(await resolver.priceOf(base)).toBeNull();
  });
});

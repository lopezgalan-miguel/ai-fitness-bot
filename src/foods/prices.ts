import { z } from "zod";
import type { Food } from "../domain/foods.ts";
import type { FoodPricesRepo } from "../storage/repos/food-prices-repo.ts";
import type { PricesRepo } from "../storage/repos/prices-repo.ts";
import { getJson, type Fetch } from "./http.ts";
import { SlidingWindowLimiter } from "./rate-limit.ts";

const PRICES_URL = "https://prices.openfoodfacts.org/api/v1/prices";
const CACHE_DAYS = 30;

/**
 * Another price source can be added without touching the dietitian.
 * `null` means the source has no price for the food (remembered); "unavailable" means it could
 * not answer now — network, server or local rate limit — and is not remembered.
 */
export interface PriceSource {
  pricePerKg(food: Food): Promise<{ pricePerKg: number; samples: number } | null | "unavailable">;
}

const itemSchema = z.looseObject({
  price: z.number(),
  currency: z.string(),
  price_per: z.string().nullish(),
  type: z.string().nullish(),
  product: z
    .looseObject({ product_quantity: z.number().nullish(), product_quantity_unit: z.string().nullish() })
    .nullish(),
});
const pageSchema = z.looseObject({ items: z.array(z.unknown()) });

const median = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? (sorted[mid] as number) : ((sorted[mid - 1] as number) + (sorted[mid] as number)) / 2;
};

export function priceKey(food: Food): string | null {
  if (food.openPricesCategory !== null) return `category:${food.openPricesCategory}`;
  if (food.barcode !== null) return `product:${food.barcode}`;
  return null;
}

/** Open Prices (ODbL): median of the most recent prices in euros, per kilo. */
export function createOpenPricesSource(opts: { userAgent: string; fetch?: Fetch; limiter?: SlidingWindowLimiter }): PriceSource {
  const fetch = opts.fetch ?? globalThis.fetch;
  const limiter = opts.limiter ?? new SlidingWindowLimiter(10, 60_000);
  return {
    async pricePerKg(food) {
      const key = priceKey(food);
      if (key === null) return null;
      if (!limiter.tryTake()) return "unavailable";
      const params = new URLSearchParams({ currency: "EUR", size: "20", order_by: "-date" });
      if (food.openPricesCategory !== null) params.set("category_tag", food.openPricesCategory);
      else params.set("product_code", food.barcode as string);
      const response = await getJson(fetch, `${PRICES_URL}?${params}`, "Open Prices", { "User-Agent": opts.userAgent });
      if (!response.ok) return "unavailable";
      const page = pageSchema.safeParse(response.body);
      if (!page.success) return "unavailable";
      const perKg = page.data.items.flatMap((raw) => {
        const item = itemSchema.safeParse(raw);
        if (!item.success || item.data.currency !== "EUR" || item.data.price <= 0) return [];
        if (item.data.price_per === "KILOGRAM") return [item.data.price];
        const qty = item.data.product?.product_quantity;
        const unit = item.data.product?.product_quantity_unit?.toLowerCase();
        if (item.data.type === "PRODUCT" && qty && qty > 0 && (unit === "g" || unit === "kg")) {
          return [item.data.price / (unit === "g" ? qty / 1000 : qty)];
        }
        return [];
      });
      if (perKg.length === 0) return null;
      return { pricePerKg: Math.round(median(perKg) * 100) / 100, samples: perKg.length };
    },
  };
}

export type PriceQuote = {
  pricePerKg: number;
  from: "user" | "own" | "cache" | "open-prices" | "web";
  /** The page of a web price, always an estimate. */
  sourceUrl?: string;
};

/**
 * The price of a food: the one the user corrected by chat, the author's list, a cached quote, the
 * external source and, last, an estimate read on the web.
 */
export function createPriceResolver(deps: {
  prices: PricesRepo;
  /** Prices saved by chat; null where there are none to look at. */
  saved: FoodPricesRepo | null;
  source: PriceSource | null;
  now?: () => Date;
}) {
  const now = deps.now ?? (() => new Date());

  async function openPrice(food: Food): Promise<PriceQuote | null> {
    const key = priceKey(food);
    if (key === null) return null;
    const cached = deps.prices.get(key, CACHE_DAYS, now());
    if (cached !== undefined) return cached.pricePerKg === null ? null : { pricePerKg: cached.pricePerKg, from: "cache" };
    if (deps.source === null) return null;
    const quote = await deps.source.pricePerKg(food);
    // A failure or a local rate-limit refusal is not "no price": only a real answer is remembered.
    if (quote === "unavailable") return null;
    deps.prices.save(key, quote?.pricePerKg ?? null, quote?.samples ?? 0, now());
    return quote === null ? null : { pricePerKg: quote.pricePerKg, from: "open-prices" };
  }

  return {
    async priceOf(food: Food): Promise<PriceQuote | null> {
      const saved = deps.saved?.get(food.ref) ?? null;
      if (saved?.origin === "user") return { pricePerKg: saved.pricePerKg, from: "user" };
      if (food.pricePerKg !== null) return { pricePerKg: food.pricePerKg, from: "own" };
      const open = await openPrice(food);
      if (open !== null || saved === null || saved.sourceUrl === null) return open;
      return { pricePerKg: saved.pricePerKg, from: "web", sourceUrl: saved.sourceUrl };
    },
  };
}

export type PriceResolver = ReturnType<typeof createPriceResolver>;

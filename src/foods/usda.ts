import { z } from "zod";
import { per100gSchema, type Per100g } from "../domain/foods.ts";
import { getJson, type Fetch } from "./http.ts";
import { SlidingWindowLimiter } from "./rate-limit.ts";
import { relevantFoods, simplerQuery } from "./relevance.ts";

const SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";

// Nutrient numbers: energy in kcal (208, or the Atwater factors 957/958), protein, fat, carbohydrate.
const ENERGY = ["208", "957", "958"];
const PROTEIN = "203";
const FAT = "204";
const CARBS = "205";

// The live search has used nutrientNumber/value; its OpenAPI spec says number/amount. Accept both.
// The food endpoint nests the number and unit: { nutrient: { number, unitName }, amount }.
const nutrientSchema = z.looseObject({
  nutrientNumber: z.union([z.string(), z.number()]).optional(),
  number: z.union([z.string(), z.number()]).optional(),
  value: z.number().optional(),
  amount: z.number().optional(),
  unitName: z.string().optional(),
  nutrient: z
    .looseObject({ number: z.union([z.string(), z.number()]).optional(), unitName: z.string().optional() })
    .optional(),
});
const searchSchema = z.looseObject({
  foods: z.array(
    z.looseObject({ fdcId: z.number(), description: z.string(), foodNutrients: z.array(nutrientSchema).default([]) }),
  ),
});

/** Read per search, to filter by relevance; and given back as candidates. */
const PAGE_SIZE = "25";
const MAX_CANDIDATES = 5;

const FOOD_URL = "https://api.nal.usda.gov/fdc/v1/food";

const portionSchema = z.looseObject({
  amount: z.number().optional(),
  modifier: z.string().optional(),
  portionDescription: z.string().optional(),
  gramWeight: z.number().optional(),
});
const foodSchema = z.looseObject({
  description: z.string().optional(),
  foodNutrients: z.array(nutrientSchema).default([]),
  foodPortions: z.array(portionSchema).default([]),
});

export type UsdaFood = { fdcId: number; name: string; per100g: Per100g };
export type UsdaFoodDetail = UsdaFood & { unitWeightG: number | null };
export type UsdaClient = {
  search(query: string): Promise<{ ok: true; foods: UsdaFood[] } | { ok: false; error: string }>;
  /** Grams of one piece of the food, from its portions; null when it is not counted by pieces. */
  unitWeight(fdcId: number): Promise<{ ok: true; unitWeightG: number | null } | { ok: false; error: string }>;
  /** One food by id, with its values per 100 g and the weight of one piece, in a single request. */
  food(fdcId: number): Promise<{ ok: true; food: UsdaFoodDetail } | { ok: false; error: string }>;
};

// A piece is a portion of one sized unit ("medium", "croissant, large"), never a measure.
const MEASURES = /\b(cups?|oz|ounces?|tbsp|tsp|tablespoons?|teaspoons?|servings?|slices?|fl|pats?|lb|grams?|g)\b/;
const SIZES = ["medium", "large", "small"];

/** The weight of one piece among a food's portions: a medium one if there is, else large, else small. */
export function pieceWeight(portions: z.infer<typeof portionSchema>[]): number | null {
  const pieces = portions.flatMap((portion) => {
    const label = (portion.modifier ?? portion.portionDescription ?? "").toLowerCase();
    const grams = portion.gramWeight;
    if ((portion.amount ?? 1) !== 1 || grams === undefined || grams <= 0 || MEASURES.test(label)) return [];
    return [{ label: label.replace(/\bextra[ -](small|large)\b/g, "extra"), grams }];
  });
  for (const size of SIZES) {
    const found = pieces.find((piece) => new RegExp(`\\b${size}\\b`).test(piece.label));
    if (found !== undefined) return found.grams;
  }
  return null;
}

function per100g(nutrients: z.infer<typeof nutrientSchema>[]): Per100g | null {
  const valueOf = (numbers: string[]) => {
    for (const number of numbers) {
      const found = nutrients.find((n) => String(n.nutrientNumber ?? n.number ?? n.nutrient?.number) === number);
      const value = found?.value ?? found?.amount;
      const unit = found?.unitName ?? found?.nutrient?.unitName;
      if (value !== undefined && (number !== "208" || unit?.toUpperCase() !== "KJ")) return value;
    }
    return undefined;
  };
  const kcal = valueOf(ENERGY);
  if (kcal === undefined) return null;
  const values = per100gSchema.safeParse({ kcal, proteinG: valueOf([PROTEIN]) ?? 0, carbsG: valueOf([CARBS]) ?? 0, fatG: valueOf([FAT]) ?? 0 });
  return values.success ? values.data : null;
}

/** Generic foods (Foundation and SR Legacy), values per 100 g. Public domain (CC0). */
export function createUsdaClient(opts: {
  apiKey: string;
  fetch?: Fetch;
  /** Published limit: 1,000 requests per hour. */
  limiter?: SlidingWindowLimiter;
}): UsdaClient {
  const fetch = opts.fetch ?? globalThis.fetch;
  const limiter = opts.limiter ?? new SlidingWindowLimiter(900, 3_600_000);
  const searchPage = async (query: string): Promise<{ ok: true; foods: UsdaFood[] } | { ok: false; error: string }> => {
    if (!limiter.tryTake()) return { ok: false, error: "USDA: alcanzado el límite de consultas por hora; prueba más tarde." };
    const params = new URLSearchParams({ query, dataType: "Foundation,SR Legacy", pageSize: PAGE_SIZE, api_key: opts.apiKey });
    const response = await getJson(fetch, `${SEARCH_URL}?${params}`, "USDA");
    if (!response.ok) return response;
    const parsed = searchSchema.safeParse(response.body);
    if (!parsed.success) return { ok: false, error: "USDA devolvió una respuesta inesperada." };
    const foods = parsed.data.foods.flatMap((food) => {
      const values = per100g(food.foodNutrients);
      return values === null ? [] : [{ fdcId: food.fdcId, name: food.description, per100g: values }];
    });
    return { ok: true, foods: relevantFoods(query, foods).slice(0, MAX_CANDIDATES) };
  };
  return {
    async search(query) {
      const result = await searchPage(query);
      if (!result.ok || result.foods.length > 0) return result;
      const simpler = simplerQuery(query);
      return simpler === null ? result : searchPage(simpler);
    },
    async unitWeight(fdcId) {
      if (!limiter.tryTake()) return { ok: false, error: "USDA: alcanzado el límite de consultas por hora; prueba más tarde." };
      const params = new URLSearchParams({ api_key: opts.apiKey });
      const response = await getJson(fetch, `${FOOD_URL}/${fdcId}?${params}`, "USDA");
      if (!response.ok) return response;
      const parsed = foodSchema.safeParse(response.body);
      if (!parsed.success) return { ok: false, error: "USDA devolvió una respuesta inesperada." };
      return { ok: true, unitWeightG: pieceWeight(parsed.data.foodPortions) };
    },
    async food(fdcId) {
      if (!limiter.tryTake()) return { ok: false, error: "USDA: alcanzado el límite de consultas por hora; prueba más tarde." };
      const params = new URLSearchParams({ api_key: opts.apiKey });
      const response = await getJson(fetch, `${FOOD_URL}/${fdcId}?${params}`, "USDA");
      if (!response.ok) return response;
      const parsed = foodSchema.safeParse(response.body);
      if (!parsed.success) return { ok: false, error: "USDA devolvió una respuesta inesperada." };
      const values = per100g(parsed.data.foodNutrients);
      if (values === null || parsed.data.description === undefined) {
        return { ok: false, error: `USDA: el alimento ${fdcId} no trae su energía ni su descripción.` };
      }
      const unitWeightG = pieceWeight(parsed.data.foodPortions);
      return { ok: true, food: { fdcId, name: parsed.data.description, per100g: values, unitWeightG } };
    },
  };
}

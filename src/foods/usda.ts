import { z } from "zod";
import { per100gSchema, type Per100g } from "../domain/foods.ts";
import { getJson, type Fetch } from "./http.ts";
import { SlidingWindowLimiter } from "./rate-limit.ts";

const SEARCH_URL = "https://api.nal.usda.gov/fdc/v1/foods/search";

// Nutrient numbers: energy in kcal (208, or the Atwater factors 957/958), protein, fat, carbohydrate.
const ENERGY = ["208", "957", "958"];
const PROTEIN = "203";
const FAT = "204";
const CARBS = "205";

// The live API has used nutrientNumber/value; its OpenAPI spec says number/amount. Accept both.
const nutrientSchema = z.looseObject({
  nutrientNumber: z.union([z.string(), z.number()]).optional(),
  number: z.union([z.string(), z.number()]).optional(),
  value: z.number().optional(),
  amount: z.number().optional(),
  unitName: z.string().optional(),
});
const searchSchema = z.looseObject({
  foods: z.array(
    z.looseObject({ fdcId: z.number(), description: z.string(), foodNutrients: z.array(nutrientSchema).default([]) }),
  ),
});

export type UsdaFood = { fdcId: number; name: string; per100g: Per100g };
export type UsdaClient = { search(query: string): Promise<{ ok: true; foods: UsdaFood[] } | { ok: false; error: string }> };

function per100g(nutrients: z.infer<typeof nutrientSchema>[]): Per100g | null {
  const valueOf = (numbers: string[]) => {
    for (const number of numbers) {
      const found = nutrients.find((n) => String(n.nutrientNumber ?? n.number) === number);
      const value = found?.value ?? found?.amount;
      if (value !== undefined && (number !== "208" || found?.unitName?.toUpperCase() !== "KJ")) return value;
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
  return {
    async search(query) {
      if (!limiter.tryTake()) return { ok: false, error: "USDA: alcanzado el límite de consultas por hora; prueba más tarde." };
      const params = new URLSearchParams({ query, dataType: "Foundation,SR Legacy", pageSize: "5", api_key: opts.apiKey });
      const response = await getJson(fetch, `${SEARCH_URL}?${params}`, "USDA");
      if (!response.ok) return response;
      const parsed = searchSchema.safeParse(response.body);
      if (!parsed.success) return { ok: false, error: "USDA devolvió una respuesta inesperada." };
      const foods = parsed.data.foods.flatMap((food) => {
        const values = per100g(food.foodNutrients);
        return values === null ? [] : [{ fdcId: food.fdcId, name: food.description, per100g: values }];
      });
      return { ok: true, foods };
    },
  };
}

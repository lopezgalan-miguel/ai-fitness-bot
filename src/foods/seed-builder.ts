import { z } from "zod";
import { FOOD_GROUPS } from "../domain/food-groups.ts";
import { cookedYield, foodKey, type SeedFoodInput } from "../domain/foods.ts";
import type { UsdaClient, UsdaFoodDetail } from "./usda.ts";

const text = z.string().trim().min(1).max(80);

/**
 * One food of config/foods.seed.sources.json: the Spanish name and the USDA food its values come
 * from, plus the author's fields. The script fetches the values; the notes stay here, out of the
 * list the bot loads.
 */
const sourceSchema = z
  .object({
    name: text,
    aliases: z.array(text).max(20).default([]),
    usdaFdcId: z.number().int().positive(),
    /** Name of the raw food of this list it is cooked from: the yield is computed. */
    cookedFrom: text.optional(),
    pricePerKg: z.number().positive().max(1000).optional(),
    exchangeGroup: text.optional(),
    foodGroup: z.enum(FOOD_GROUPS).optional(),
    foodFamily: text.optional(),
    shopSection: text.optional(),
    openPricesCategory: z.string().optional(),
    /** Overrides the piece USDA gives, or sets one it lacks. */
    unitWeightG: z.number().positive().max(2000).optional(),
    priceNote: z.string().max(400).optional(),
    note: z.string().max(400).optional(),
  })
  .strict();
const sourcesSchema = z.object({ foods: z.array(sourceSchema) });

export type SeedSources = z.input<typeof sourcesSchema>;
export type SeedSource = z.input<typeof sourceSchema>;

export function parseSeedSources(raw: unknown): { ok: true; sources: z.output<typeof sourcesSchema> } | { ok: false; detail: string } {
  const parsed = sourcesSchema.safeParse(raw);
  if (parsed.success) return { ok: true, sources: parsed.data };
  return { ok: false, detail: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`).join("; ") };
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/**
 * The food list the bot loads, from the sources and the USDA foods fetched for them. Foods of the
 * current list that are not in the sources (added by hand) are kept after them.
 */
export function buildFoodsSeed(
  sources: SeedSources,
  fetched: ReadonlyMap<number, UsdaFoodDetail>,
  existing: readonly SeedFoodInput[],
): { ok: true; foods: SeedFoodInput[] } | { ok: false; errors: string[] } {
  const byKey = new Map(sources.foods.map((source) => [foodKey(source.name), source]));
  const errors: string[] = [];
  const foods: SeedFoodInput[] = [];
  for (const source of sources.foods) {
    const usda = fetched.get(source.usdaFdcId);
    if (usda === undefined) {
      errors.push(`${source.name}: USDA no devolvió el alimento ${source.usdaFdcId}`);
      continue;
    }
    const per100g = {
      kcal: round2(usda.per100g.kcal),
      proteinG: round2(usda.per100g.proteinG),
      carbsG: round2(usda.per100g.carbsG),
      fatG: round2(usda.per100g.fatG),
    };
    let cookedFrom: SeedFoodInput["cookedFrom"];
    if (source.cookedFrom !== undefined) {
      const raw = byKey.get(foodKey(source.cookedFrom));
      const rawUsda = raw === undefined ? undefined : fetched.get(raw.usdaFdcId);
      if (raw === undefined || rawUsda === undefined) {
        errors.push(`${source.name}: su alimento crudo, ${source.cookedFrom}, no está en la lista`);
        continue;
      }
      const yieldValue = cookedYield(rawUsda.per100g, usda.per100g);
      if (yieldValue === null) {
        errors.push(`${source.name}: no se puede calcular el rendimiento desde ${raw.name}`);
        continue;
      }
      cookedFrom = { food: raw.name, yield: yieldValue };
    }
    const unitWeightG = source.unitWeightG ?? usda.unitWeightG ?? undefined;
    foods.push({
      name: source.name,
      aliases: source.aliases ?? [],
      per100g,
      ...(source.pricePerKg !== undefined && { pricePerKg: source.pricePerKg }),
      ...(source.exchangeGroup !== undefined && { exchangeGroup: source.exchangeGroup }),
      ...(source.foodGroup !== undefined && { foodGroup: source.foodGroup }),
      ...(source.foodFamily !== undefined && { foodFamily: source.foodFamily }),
      ...(source.shopSection !== undefined && { shopSection: source.shopSection }),
      ...(cookedFrom !== undefined && { cookedFrom }),
      ...(source.openPricesCategory !== undefined && { openPricesCategory: source.openPricesCategory }),
      ...(unitWeightG !== undefined && { unitWeightG }),
      source: { usdaFdcId: usda.fdcId, name: usda.name },
    });
  }
  if (errors.length) return { ok: false, errors };
  const kept = existing.filter((food) => !byKey.has(foodKey(food.name)));
  return { ok: true, foods: [...foods, ...kept] };
}

/** Fetches each USDA food once, in order (the API allows 1,000 requests an hour). Never throws. */
export async function fetchUsdaFoods(
  usda: Pick<UsdaClient, "food">,
  fdcIds: readonly number[],
): Promise<{ foods: Map<number, UsdaFoodDetail>; errors: string[] }> {
  const foods = new Map<number, UsdaFoodDetail>();
  const errors: string[] = [];
  for (const fdcId of new Set(fdcIds)) {
    const result = await usda.food(fdcId);
    if (result.ok) foods.set(fdcId, result.food);
    else errors.push(`${fdcId}: ${result.error}`);
  }
  return { foods, errors };
}

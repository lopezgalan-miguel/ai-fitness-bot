import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { FOOD_GROUPS, type FoodGroup } from "./food-groups.ts";

export const FOOD_SOURCES = ["own", "usda", "off"] as const;
export type FoodSource = (typeof FOOD_SOURCES)[number];
/** Where a food comes from and its id there: `own:12`, `usda:171477`, `off:3017624010701`. */
export type FoodRef = `${FoodSource}:${string}`;

export function parseFoodRef(ref: string): { source: FoodSource; id: string } | null {
  const match = /^(own|usda|off):(\w+)$/.exec(ref);
  return match === null ? null : { source: match[1] as FoodSource, id: match[2] as string };
}

/** Name key for matching: lower case, no accents, single spaces. */
export function foodKey(name: string): string {
  return name.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim().replace(/\s+/g, " ");
}

/** Whether the user excludes a food, by a word of its name or an alias («pollo» is not in «repollo»), singular or plural. */
export function isExcludedFood(food: Pick<Food, "name" | "aliases">, exclusions: string[]): boolean {
  const excluded = exclusions.map((exclusion) => foodKey(exclusion).replace(/s$/, "")).filter((key) => key !== "");
  return [food.name, ...food.aliases].map(foodKey).some((key) => excluded.some((ex) => ` ${key}`.includes(` ${ex}`)));
}

export const per100gSchema = z
  .object({
    kcal: z.number().min(0).max(900),
    proteinG: z.number().min(0).max(100),
    carbsG: z.number().min(0).max(100),
    fatG: z.number().min(0).max(100),
  })
  .strict();
export type Per100g = z.infer<typeof per100gSchema>;

export type FoodOrigin = "seed" | "user" | "estimated";

/** A food from any source, with its values per 100 g. Price and groups only exist for own foods. */
export type Food = {
  ref: FoodRef;
  source: FoodSource;
  /** The name shown to the user: in Spanish (a USDA food's, once the translator has written it). */
  name: string;
  /** The name at the source when it differs, kept to search and to cite it: USDA's English description. */
  sourceName: string | null;
  aliases: string[];
  per100g: Per100g;
  pricePerKg: number | null;
  exchangeGroup: string | null;
  /** What it is, for the weekly frequencies; null until someone classifies it. */
  foodGroup: FoodGroup | null;
  /** The kind of food for the variety (pasta, arroz); null: the first word of its name. */
  foodFamily: string | null;
  shopSection: string | null;
  /** For a cooked own food: the raw own food it is bought as, and cooked grams per raw gram. */
  rawFood: { name: string; cookedYield: number } | null;
  openPricesCategory: string | null;
  origin: FoodOrigin | null;
  barcode: string | null;
  quantityG: number | null;
  /** Grams of one piece, for a food counted by units (an egg, a banana): shown next to the grams. */
  unitWeightG: number | null;
  /** The page an own food's estimated values were read on; null for any other origin. */
  sourceUrl: string | null;
};

const text = z.string().trim().min(1).max(80);

/** One entry of the author's food list (config/foods.seed.json). */
export const seedFoodSchema = z
  .object({
    name: text,
    aliases: z.array(text).max(20).default([]),
    per100g: per100gSchema,
    pricePerKg: z.number().positive().max(1000).optional(),
    exchangeGroup: text.optional(),
    foodGroup: z.enum(FOOD_GROUPS).optional(),
    foodFamily: text.optional(),
    shopSection: text.optional(),
    cookedFrom: z.object({ food: text, yield: z.number().min(0.2).max(5) }).strict().optional(),
    openPricesCategory: z.string().regex(/^[a-z]{2}:[a-z0-9-]+$/, "Formato como en:bananas").optional(),
    /** Grams of one piece, for a food counted by units (an egg, a piece of fruit). */
    unitWeightG: z.number().positive().max(2000).optional(),
    /** The USDA food the values come from, with its English description, to cite it. */
    source: z
      .object({ usdaFdcId: z.number().int().positive(), name: z.string().trim().min(1).max(200) })
      .strict()
      .optional(),
  })
  .strict();
export type SeedFood = z.output<typeof seedFoodSchema>;
export type SeedFoodInput = z.input<typeof seedFoodSchema>;

const seedSchema = z
  .object({ foods: z.array(seedFoodSchema) })
  .superRefine(({ foods }, ctx) => {
    const keys = new Set<string>();
    for (const [i, food] of foods.entries()) {
      const key = foodKey(food.name);
      if (keys.has(key)) ctx.addIssue({ code: "custom", path: ["foods", i, "name"], message: `Repetido: ${food.name}` });
      keys.add(key);
    }
    for (const [i, food] of foods.entries()) {
      if (food.cookedFrom !== undefined && !keys.has(foodKey(food.cookedFrom.food))) {
        ctx.addIssue({
          code: "custom",
          path: ["foods", i, "cookedFrom", "food"],
          message: `No está en la lista: ${food.cookedFrom.food}`,
        });
      }
    }
  });

export type FoodsSeedLoad =
  | { ok: true; foods: SeedFood[] }
  | { ok: false; reason: "missing" | "invalid"; detail: string };

/** Reads the author's food list. Keys starting with `_` are notes in the template and are ignored. */
export function loadFoodsSeed(path: string): FoodsSeedLoad {
  if (!existsSync(path)) return { ok: false, reason: "missing", detail: `No existe ${path}` };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, reason: "invalid", detail: `JSON no válido: ${(error as Error).message}` };
  }
  return parseFoodsSeed(raw);
}

/** Validates a food list already read: the same checks as loading it from its file. */
export function parseFoodsSeed(raw: unknown): FoodsSeedLoad {
  const parsed = seedSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return { ok: false, reason: "invalid", detail: issues.join("; ") };
  }
  return { ok: true, foods: parsed.data.foods };
}

/**
 * Cooked grams per raw gram, from the values per 100 g of the raw and the cooked food. Cooking
 * changes the water, not the main macro (the starch of rice, the protein of chicken), so the yield
 * is that macro raw over cooked, to two decimals. Null if the cooked food lacks it.
 */
export function cookedYield(raw: Per100g, cooked: Per100g): number | null {
  const macros = ["proteinG", "carbsG", "fatG"] as const;
  const main = macros.reduce((best, macro) => (raw[macro] > raw[best] ? macro : best));
  if (raw[main] <= 0 || cooked[main] <= 0) return null;
  return Math.round((raw[main] / cooked[main]) * 100) / 100;
}

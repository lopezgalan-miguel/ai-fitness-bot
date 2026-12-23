import type { DatabaseSync } from "node:sqlite";
import type { FoodGroup } from "../../domain/food-groups.ts";
import {
  foodKey,
  parseFoodRef,
  type Food,
  type FoodOrigin,
  type FoodRef,
  type Per100g,
  type SeedFood,
} from "../../domain/foods.ts";

type Row = Record<string, unknown>;

const nullableText = (value: unknown) => (value === null || value === undefined ? null : String(value));
const nullableNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

const per100gOf = (row: Row): Per100g => ({
  kcal: Number(row.kcal),
  proteinG: Number(row.protein_g),
  carbsG: Number(row.carbs_g),
  fatG: Number(row.fat_g),
});

const empty = {
  pricePerKg: null,
  exchangeGroup: null,
  foodGroup: null,
  foodFamily: null,
  shopSection: null,
  rawFood: null,
  openPricesCategory: null,
  origin: null,
  barcode: null,
  quantityG: null,
  sourceName: null,
  unitWeightG: null,
  sourceUrl: null,
} as const;

const groupOf = (row: Row) => ({
  foodGroup: nullableText(row.food_group) as FoodGroup | null,
  foodFamily: nullableText(row.food_family),
});

function ownFood(row: Row): Food {
  const rawName = nullableText(row.raw_food_name);
  return {
    ...empty,
    ref: `own:${Number(row.id)}`,
    source: "own",
    name: String(row.name),
    aliases: JSON.parse(String(row.aliases)) as string[],
    per100g: per100gOf(row),
    pricePerKg: nullableNumber(row.price_per_kg),
    exchangeGroup: nullableText(row.exchange_group),
    shopSection: nullableText(row.shop_section),
    rawFood: rawName === null ? null : { name: rawName, cookedYield: Number(row.cooked_yield) },
    openPricesCategory: nullableText(row.open_prices_category),
    origin: String(row.origin) as FoodOrigin,
    unitWeightG: nullableNumber(row.unit_weight_g),
    sourceName: nullableText(row.source_name),
    sourceUrl: nullableText(row.source_url),
    ...groupOf(row),
  };
}

// Shown in Spanish once translated; until then (or if the translation failed), in English.
const usdaFood = (row: Row): Food => ({
  ...empty,
  ref: `usda:${Number(row.fdc_id)}`,
  source: "usda",
  name: nullableText(row.name_es) ?? String(row.name),
  sourceName: String(row.name),
  aliases: [],
  per100g: per100gOf(row),
  unitWeightG: nullableNumber(row.unit_weight_g),
  ...groupOf(row),
});

const offFood = (row: Row): Food => ({
  ...empty,
  ref: `off:${String(row.barcode)}`,
  source: "off",
  name: String(row.name),
  aliases: [],
  per100g: per100gOf(row),
  barcode: String(row.barcode),
  quantityG: nullableNumber(row.quantity_g),
  ...groupOf(row),
});

export type OwnFoodInput = {
  name: string;
  aliases?: string[];
  per100g: Per100g;
  pricePerKg?: number;
  exchangeGroup?: string;
  shopSection?: string;
  foodGroup?: FoodGroup;
  foodFamily?: string;
  unitWeightG?: number;
  origin: "user" | "estimated";
  /** The page the values were read on, for an estimate from the web. */
  sourceUrl?: string;
};

export class FoodsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Loads the author's list. Entries the user corrected (origin user or estimated) are kept. */
  upsertSeed(foods: SeedFood[], now: Date = new Date()): void {
    const statement = this.db.prepare(
      `INSERT INTO foods_own (user_id, name, name_key, aliases, kcal, protein_g, carbs_g, fat_g, price_per_kg,
         exchange_group, shop_section, raw_food_name, cooked_yield, open_prices_category, unit_weight_g, source_ref, source_name,
         food_group, food_family, origin, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed', ?)
       ON CONFLICT (user_id, name_key) DO UPDATE SET
         name = excluded.name, aliases = excluded.aliases, kcal = excluded.kcal, protein_g = excluded.protein_g,
         carbs_g = excluded.carbs_g, fat_g = excluded.fat_g, price_per_kg = excluded.price_per_kg,
         exchange_group = excluded.exchange_group, shop_section = excluded.shop_section,
         raw_food_name = excluded.raw_food_name, cooked_yield = excluded.cooked_yield,
         open_prices_category = excluded.open_prices_category, unit_weight_g = excluded.unit_weight_g,
         food_group = COALESCE(excluded.food_group, foods_own.food_group),
         food_family = COALESCE(excluded.food_family, foods_own.food_family),
         source_ref = excluded.source_ref, source_name = excluded.source_name, updated_at = excluded.updated_at
       WHERE foods_own.origin = 'seed'`,
    );
    this.db.exec("BEGIN");
    try {
      for (const food of foods) {
        statement.run(
          this.userId,
          food.name,
          foodKey(food.name),
          JSON.stringify(food.aliases),
          food.per100g.kcal,
          food.per100g.proteinG,
          food.per100g.carbsG,
          food.per100g.fatG,
          food.pricePerKg ?? null,
          food.exchangeGroup ?? null,
          food.shopSection ?? null,
          food.cookedFrom?.food ?? null,
          food.cookedFrom?.yield ?? null,
          food.openPricesCategory ?? null,
          food.unitWeightG ?? null,
          food.source === undefined ? null : `usda:${food.source.usdaFdcId}`,
          food.source?.name ?? null,
          food.foodGroup ?? null,
          food.foodFamily ?? null,
          now.toISOString(),
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** A food the user dictates (or the model estimates as a last resort); it wins over the seed. */
  saveOwn(food: OwnFoodInput, now: Date = new Date()): Food {
    this.db
      .prepare(
        `INSERT INTO foods_own (user_id, name, name_key, aliases, kcal, protein_g, carbs_g, fat_g, price_per_kg,
           exchange_group, shop_section, unit_weight_g, source_url, food_group, food_family, origin, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (user_id, name_key) DO UPDATE SET
           aliases = excluded.aliases, kcal = excluded.kcal, protein_g = excluded.protein_g,
           carbs_g = excluded.carbs_g, fat_g = excluded.fat_g,
           price_per_kg = COALESCE(excluded.price_per_kg, foods_own.price_per_kg),
           exchange_group = COALESCE(excluded.exchange_group, foods_own.exchange_group),
           shop_section = COALESCE(excluded.shop_section, foods_own.shop_section),
           unit_weight_g = COALESCE(excluded.unit_weight_g, foods_own.unit_weight_g),
           food_group = COALESCE(excluded.food_group, foods_own.food_group),
           food_family = COALESCE(excluded.food_family, foods_own.food_family),
           source_ref = NULL, source_name = NULL, source_url = excluded.source_url,
           origin = excluded.origin, updated_at = excluded.updated_at`,
      )
      .run(
        this.userId,
        food.name.trim(),
        foodKey(food.name),
        JSON.stringify(food.aliases ?? []),
        food.per100g.kcal,
        food.per100g.proteinG,
        food.per100g.carbsG,
        food.per100g.fatG,
        food.pricePerKg ?? null,
        food.exchangeGroup ?? null,
        food.shopSection ?? null,
        food.unitWeightG ?? null,
        food.sourceUrl ?? null,
        food.foodGroup ?? null,
        food.foodFamily ?? null,
        food.origin,
        now.toISOString(),
      );
    return this.findOwn(food.name)[0] as Food;
  }

  /** Own foods whose name or alias matches exactly; failing that, those that contain the words. */
  findOwn(name: string, limit = 5): Food[] {
    const key = foodKey(name);
    const all = this.db
      .prepare("SELECT * FROM foods_own WHERE user_id = ? ORDER BY id")
      .all(this.userId)
      .map(ownFood);
    const keysOf = (food: Food) => [food.name, ...food.aliases].map(foodKey);
    const exact = all.filter((food) => keysOf(food).includes(key));
    if (exact.length > 0) return exact.slice(0, limit);
    return all.filter((food) => keysOf(food).some((k) => k.includes(key))).slice(0, limit);
  }

  /** Every own food, in the order it was added. */
  listOwn(): Food[] {
    return this.db.prepare("SELECT * FROM foods_own WHERE user_id = ? ORDER BY id").all(this.userId).map(ownFood);
  }

  /** Says what a food is. */
  classify(ref: string, foodGroup: FoodGroup, foodFamily: string | null): void {
    const parsed = parseFoodRef(ref);
    if (parsed === null) return;
    const [table, column] = {
      own: ["foods_own", "id"],
      usda: ["foods_usda", "fdc_id"],
      off: ["foods_off", "barcode"],
    }[parsed.source] as [string, string];
    this.db
      .prepare(`UPDATE ${table} SET food_group = ?, food_family = ? WHERE user_id = ? AND ${column} = ?`)
      .run(foodGroup, foodFamily, this.userId, parsed.id);
  }

  ownInGroup(exchangeGroup: string): Food[] {
    return this.db
      .prepare("SELECT * FROM foods_own WHERE user_id = ? AND exchange_group = ? ORDER BY id")
      .all(this.userId, exchangeGroup)
      .map(ownFood);
  }

  getByRef(ref: string): Food | null {
    const parsed = parseFoodRef(ref);
    if (parsed === null) return null;
    const [table, column, map] =
      parsed.source === "own"
        ? (["foods_own", "id", ownFood] as const)
        : parsed.source === "usda"
          ? (["foods_usda", "fdc_id", usdaFood] as const)
          : (["foods_off", "barcode", offFood] as const);
    const row = this.db.prepare(`SELECT * FROM ${table} WHERE user_id = ? AND ${column} = ?`).get(this.userId, parsed.id);
    return row === undefined ? null : map(row);
  }

  /** Caches USDA foods. A food fetched again keeps its Spanish name unless USDA renamed it. */
  saveUsda(foods: { fdcId: number; name: string; per100g: Per100g }[], now: Date = new Date()): void {
    const statement = this.db.prepare(
      `INSERT INTO foods_usda (user_id, fdc_id, name, kcal, protein_g, carbs_g, fat_g, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, fdc_id) DO UPDATE SET
         name_es = CASE WHEN foods_usda.name = excluded.name THEN foods_usda.name_es END,
         name = excluded.name, kcal = excluded.kcal, protein_g = excluded.protein_g, carbs_g = excluded.carbs_g,
         fat_g = excluded.fat_g, fetched_at = excluded.fetched_at`,
    );
    for (const food of foods) {
      const { kcal, proteinG, carbsG, fatG } = food.per100g;
      statement.run(this.userId, food.fdcId, food.name, kcal, proteinG, carbsG, fatG, now.toISOString());
    }
  }

  /** Cached USDA foods still without a Spanish name: all of them, or those among `fdcIds` in that order. */
  usdaWithoutSpanishName(fdcIds?: number[]): { fdcId: number; name: string }[] {
    if (fdcIds?.length === 0) return [];
    const among = fdcIds === undefined ? "" : ` AND fdc_id IN (${fdcIds.map(() => "?").join(", ")})`;
    const foods = this.db
      .prepare(`SELECT fdc_id, name FROM foods_usda WHERE user_id = ? AND name_es IS NULL${among} ORDER BY fdc_id`)
      .all(this.userId, ...(fdcIds ?? []))
      .map((row) => ({ fdcId: Number(row.fdc_id), name: String(row.name) }));
    return fdcIds === undefined ? foods : foods.sort((a, b) => fdcIds.indexOf(a.fdcId) - fdcIds.indexOf(b.fdcId));
  }

  /** The Spanish names the translator wrote, shown from now on instead of USDA's English description. */
  saveUsdaSpanishNames(names: { fdcId: number; nameEs: string }[]): void {
    const statement = this.db.prepare("UPDATE foods_usda SET name_es = ? WHERE user_id = ? AND fdc_id = ?");
    for (const { fdcId, nameEs } of names) statement.run(nameEs.trim(), this.userId, fdcId);
  }

  /** Cached USDA foods whose portions were never looked at: all of them, or those among `fdcIds`. */
  usdaWithoutUnitCheck(fdcIds?: number[]): number[] {
    if (fdcIds?.length === 0) return [];
    const among = fdcIds === undefined ? "" : ` AND fdc_id IN (${fdcIds.map(() => "?").join(", ")})`;
    return this.db
      .prepare(`SELECT fdc_id FROM foods_usda WHERE user_id = ? AND unit_checked_at IS NULL${among} ORDER BY fdc_id`)
      .all(this.userId, ...(fdcIds ?? []))
      .map((row) => Number(row.fdc_id));
  }

  /** The weight of one piece of a USDA food from its portions, or null when it has none: checked either way. */
  saveUsdaUnitWeight(fdcId: number, unitWeightG: number | null, now: Date = new Date()): void {
    this.db
      .prepare("UPDATE foods_usda SET unit_weight_g = ?, unit_checked_at = ? WHERE user_id = ? AND fdc_id = ?")
      .run(unitWeightG, now.toISOString(), this.userId, fdcId);
  }

  saveOff(food: { barcode: string; name: string; quantityG: number | null; per100g: Per100g }, now: Date = new Date()): void {
    const { kcal, proteinG, carbsG, fatG } = food.per100g;
    this.db
      .prepare(
        `INSERT OR REPLACE INTO foods_off (user_id, barcode, name, quantity_g, kcal, protein_g, carbs_g, fat_g, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(this.userId, food.barcode, food.name, food.quantityG, kcal, proteinG, carbsG, fatG, now.toISOString());
  }

  /** Refs found for a query before, or null if it was never asked. An empty list is a remembered miss. */
  getCachedSearch(source: "usda" | "off", query: string): FoodRef[] | null {
    const row = this.db
      .prepare("SELECT refs FROM food_search_cache WHERE user_id = ? AND source = ? AND query_key = ?")
      .get(this.userId, source, foodKey(query));
    return row === undefined ? null : (JSON.parse(String(row.refs)) as FoodRef[]);
  }

  saveSearch(source: "usda" | "off", query: string, refs: FoodRef[], now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO food_search_cache (user_id, source, query_key, refs, fetched_at) VALUES (?, ?, ?, ?, ?)`,
      )
      .run(this.userId, source, foodKey(query), JSON.stringify(refs), now.toISOString());
  }

  /** External candidates already found for a Spanish food name; null if never looked up. */
  getNameRefs(name: string): FoodRef[] | null {
    const row = this.db
      .prepare("SELECT refs FROM food_name_cache WHERE user_id = ? AND name_key = ?")
      .get(this.userId, foodKey(name));
    return row === undefined ? null : (JSON.parse(String(row.refs)) as FoodRef[]);
  }

  saveNameRefs(name: string, refs: FoodRef[], now: Date = new Date()): void {
    this.db
      .prepare("INSERT OR REPLACE INTO food_name_cache (user_id, name_key, refs, saved_at) VALUES (?, ?, ?, ?)")
      .run(this.userId, foodKey(name), JSON.stringify(refs), now.toISOString());
  }
}

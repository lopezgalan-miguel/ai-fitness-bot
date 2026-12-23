import type { FoodGroup } from "./food-groups.ts";
import { foodKey, type Food } from "./foods.ts";

export type Portion = { min: number; max: number };

/**
 * What a person normally eats of a food in one meal, in grams of the raw food. The code never moves
 * a portion out of it, and a menu that goes over the maximum is rejected. They widen AESAN's
 * servings (knowledge/criterios-nutricion.md) to fit from a deficit to a surplus: practical criteria.
 */
const PORTIONS: Partial<Record<FoodGroup, Portion>> = {
  poultry: { min: 100, max: 220 },
  red_meat: { min: 100, max: 200 },
  processed_meat: { min: 20, max: 60 },
  white_fish: { min: 125, max: 250 },
  oily_fish: { min: 100, max: 200 },
  seafood: { min: 100, max: 220 },
  eggs: { min: 50, max: 200 },
  whole_grains: { min: 50, max: 120 },
  refined_grains: { min: 50, max: 120 },
  tubers: { min: 100, max: 350 },
  nuts: { min: 15, max: 40 },
  olive_oil: { min: 4, max: 25 },
  other_fats: { min: 10, max: 150 },
  other: { min: 5, max: 300 },
};
const BREAD_OR_OATS: Portion = { min: 30, max: 120 };
const EGG_WHITE: Portion = { min: 30, max: 150 };
const TEXTURED_SOY: Portion = { min: 25, max: 60 };
const DRY_LEGUME: Portion = { min: 40, max: 100 };
const MOIST_LEGUME: Portion = { min: 80, max: 200 };
const MILK_OR_YOGURT: Portion = { min: 80, max: 300 };
const CHEESE: Portion = { min: 30, max: 200 };

/** The most of a food in a whole day, by family, for what gets added at every meal to make the figures fit. */
const DAILY_MAX: Readonly<Record<string, number>> = { pan: 240, clara: 150, bebida: 500 };

/** What a food is when its family is not given: the first word of its name («Arroz blanco cocido» → «arroz»). */
export const defaultFamily = (name: string): string => foodKey(name).split(" ")[0] ?? foodKey(name);
export const familyOf = (food: Food): string => foodKey(food.foodFamily ?? defaultFamily(food.rawFood?.name ?? food.name));
export const dailyMaxOf = (food: Food): number | null => DAILY_MAX[familyOf(food)] ?? null;

/** null for what has no portion here: vegetables and fruit (they have a minimum a day), sweets, unclassified. */
export function portionOf(food: Food): Portion | null {
  if (food.foodGroup === null) return null;
  if (["pan", "avena"].includes(familyOf(food))) return BREAD_OR_OATS;
  if (familyOf(food) === "clara") return EGG_WHITE;
  if (familyOf(food) === "soja") return TEXTURED_SOY;
  // Tofu or edamame are eaten as weighed; a dry legume more than doubles its weight.
  if (food.foodGroup === "legumes") return food.rawFood === null && food.per100g.kcal < 250 ? MOIST_LEGUME : DRY_LEGUME;
  if (food.foodGroup === "dairy") return food.per100g.proteinG >= 9 ? CHEESE : MILK_OR_YOGURT;
  return PORTIONS[food.foodGroup] ?? null;
}

export const rawGrams = (food: Food, grams: number): number => (food.rawFood === null ? grams : grams / food.rawFood.cookedYield);

import type { Targets, Totals } from "./diet.ts";
import type { FoodRef, Per100g } from "./foods.ts";

/** How a meal reached the bot: estimated from a photo, or described in words. */
export type MealOrigin = "photo" | "text";
/** How sure the estimate of a photo is; a meal told in words with its grams is "high". */
export type MealConfidence = "high" | "medium" | "low";

/**
 * One food of a meal, with the values per 100 g it was counted with: a later correction of the
 * food does not change a meal already logged. `estimated`: the values are the model's last resort
 * or were read on the web (`sourceUrl`, their page).
 */
export type MealItem = { food: FoodRef; name: string; grams: number; per100g: Per100g; estimated: boolean; sourceUrl?: string };

const round1 = (value: number) => Math.round(value * 10) / 10;
const ZERO: Totals = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };

function add(a: Totals, b: Totals): Totals {
  return { kcal: a.kcal + b.kcal, proteinG: a.proteinG + b.proteinG, carbsG: a.carbsG + b.carbsG, fatG: a.fatG + b.fatG };
}

const rounded = (t: Totals): Totals => ({ kcal: round1(t.kcal), proteinG: round1(t.proteinG), carbsG: round1(t.carbsG), fatG: round1(t.fatG) });

/** A meal's kcal and macros: each food's values per 100 g times its grams, added, rounded to 0.1. */
export function mealTotals(items: readonly MealItem[]): Totals {
  const sum = items.reduce((acc, { grams, per100g }) => {
    const f = grams / 100;
    return add(acc, { kcal: per100g.kcal * f, proteinG: per100g.proteinG * f, carbsG: per100g.carbsG * f, fatG: per100g.fatG * f });
  }, ZERO);
  return rounded(sum);
}

export type DayProgress = { eaten: Totals; target: Totals | null; remaining: Totals | null };

/**
 * What the day's confirmed meals add up to and, with an active diet, what is left to its targets
 * (negative: eaten beyond the target). Rounded to 0.1.
 */
export function dayProgress(meals: readonly Totals[], targets: Targets | null): DayProgress {
  const eaten = meals.reduce(add, ZERO);
  if (targets === null) return { eaten: rounded(eaten), target: null, remaining: null };
  const target: Totals = { kcal: targets.targetKcal, proteinG: targets.proteinG, carbsG: targets.carbsG, fatG: targets.fatG };
  const remaining: Totals = {
    kcal: target.kcal - eaten.kcal,
    proteinG: target.proteinG - eaten.proteinG,
    carbsG: target.carbsG - eaten.carbsG,
    fatG: target.fatG - eaten.fatG,
  };
  return { eaten: rounded(eaten), target, remaining: rounded(remaining) };
}

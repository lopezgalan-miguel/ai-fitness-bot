import type { Targets, Totals } from "./diet.ts";
import type { FoodRef, Per100g } from "./foods.ts";
import { shiftDate } from "./schedule.ts";

/** Which meal of the day it is. "extra" is any other: a day can have as many as the user eats, whatever the diet says. */
export const MEAL_TYPES = ["breakfast", "mid_morning", "lunch", "snack", "dinner", "extra"] as const;
export type MealType = (typeof MEAL_TYPES)[number];

export const MEAL_TYPE_NAME: Record<MealType, string> = {
  breakfast: "Desayuno",
  mid_morning: "Almuerzo",
  lunch: "Comida",
  snack: "Merienda",
  dinner: "Cena",
  extra: "Comida extra",
};

/** Where a meal of an earlier day goes when the user does not say the time: only its order in the day depends on it. */
export const USUAL_TIME: Record<MealType, string> = {
  breakfast: "08:30",
  mid_morning: "11:00",
  lunch: "14:30",
  snack: "18:00",
  dinner: "21:00",
  extra: "12:00",
};

/** The meal and its day in words, as in "Desayuno de hoy, sábado 26". Null type: logged before the types existed. */
export function mealLabel(type: MealType | null, date: string, today: string): string {
  const name = type === null ? "Comida sin tipo" : MEAL_TYPE_NAME[type];
  const at = new Date(`${date}T00:00:00Z`);
  const part = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", ...options }).format(at);
  const day = `${part({ weekday: "long" })} ${at.getUTCDate()}`;
  if (date === today) return `${name} de hoy, ${day}`;
  if (date === shiftDate(today, -1)) return `${name} de ayer, ${day}`;
  return `${name} del ${day} de ${part({ month: "long" })}`;
}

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

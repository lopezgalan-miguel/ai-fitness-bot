import { z } from "zod";
import { isExcludedFood, type Food, type FoodRef } from "./foods.ts";

export const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Day = (typeof DAYS)[number];

const itemSchema = z
  .object({
    food: z.string().regex(/^(own|usda|off):\w+$/, "Usa la referencia que devuelve lookup_food, como own:12"),
    grams: z.number().positive().max(2000),
  })
  .strict();
/** Grams or calories written in words: the code moves the grams afterwards, so a figure in a text would lie. */
const WRITTEN_AMOUNT = /\d\s*(g|gr|grs|gramos?|kg|kilos?|kcal|calor[ií]as)(?![\p{L}])/iu;
const preparationSchema = z
  .string()
  .trim()
  .min(1)
  .max(300)
  .refine((text) => !WRITTEN_AMOUNT.test(text), "La preparación no lleva gramos ni kcal: las cantidades ya salen de los alimentos");
const mealSchema = z
  .object({
    name: z.string().trim().min(1).max(40),
    items: z.array(itemSchema).min(1).max(15),
    /** Optional: how to cook it, in words. Written by the dietitian; plans saved before it existed have none. */
    preparation: preparationSchema.optional(),
  })
  .strict();
const daySchema = z.object({ day: z.enum(DAYS), meals: z.array(mealSchema).min(1).max(8) }).strict();

/** A weekly menu: seven days, each with its meals and foods in grams (as weighed: raw or cooked). */
export const dietPlanSchema = z
  .object({ days: z.array(daySchema).length(7), notes: z.string().max(500).optional() })
  .strict()
  .refine((plan) => new Set(plan.days.map((d) => d.day)).size === 7, {
    message: "Cada día de la semana debe aparecer una vez",
    path: ["days"],
  });
export type DietPlan = z.infer<typeof dietPlanSchema>;

export type Totals = { kcal: number; proteinG: number; carbsG: number; fatG: number };
export type Targets = { targetKcal: number; proteinG: number; carbsG: number; fatG: number };
export type Tolerances = { kcalTolerancePct: number; macroTolerancePct: number };

const round1 = (value: number) => Math.round(value * 10) / 10;
const round2 = (value: number) => Math.round(value * 100) / 100;
const MACROS = ["proteinG", "carbsG", "fatG"] as const;

export function itemTotals(food: Food, grams: number): Totals {
  const f = grams / 100;
  return {
    kcal: food.per100g.kcal * f,
    proteinG: food.per100g.proteinG * f,
    carbsG: food.per100g.carbsG * f,
    fatG: food.per100g.fatG * f,
  };
}

/** Share of the energy that comes from each macro, in % (4, 4 and 9 kcal per gram); null without any. */
export function macroShares(t: Pick<Totals, "proteinG" | "carbsG" | "fatG">): { proteinPct: number; carbsPct: number; fatPct: number } | null {
  const energy = { protein: t.proteinG * 4, carbs: t.carbsG * 4, fat: t.fatG * 9 };
  const total = energy.protein + energy.carbs + energy.fat;
  if (total <= 0) return null;
  return { proteinPct: (energy.protein / total) * 100, carbsPct: (energy.carbs / total) * 100, fatPct: (energy.fat / total) * 100 };
}

const pct = (actual: number, target: number) => ((actual - target) / target) * 100;

export type DayEvaluation = {
  day: Day;
  totals: Totals;
  deviationPct: Totals;
  withinTolerance: boolean;
};

const roundTotals = (t: Totals): Totals => ({
  kcal: round1(t.kcal),
  proteinG: round1(t.proteinG),
  carbsG: round1(t.carbsG),
  fatG: round1(t.fatG),
});

/** Exact (unrounded) sums of each day, and the foods the data does not know (each once). */
function sumDays(plan: DietPlan, foods: Map<string, Food>): { days: { day: Day; sum: Totals }[]; unknownFoods: string[] } {
  const unknown = new Set<string>();
  const days = plan.days.map((day) => {
    const sum: Totals = { kcal: 0, proteinG: 0, carbsG: 0, fatG: 0 };
    for (const item of day.meals.flatMap((meal) => meal.items)) {
      const food = foods.get(item.food);
      if (food === undefined) {
        unknown.add(item.food);
        continue;
      }
      const t = itemTotals(food, item.grams);
      sum.kcal += t.kcal;
      sum.proteinG += t.proteinG;
      sum.carbsG += t.carbsG;
      sum.fatG += t.fatG;
    }
    return { day: day.day, sum };
  });
  return { days, unknownFoods: [...unknown] };
}

/** Each day's totals of a plan from the food data, rounded to 0.1, and the foods it does not know (each once). */
export function dailyTotals(plan: DietPlan, foods: Map<string, Food>): { days: { day: Day; totals: Totals }[]; unknownFoods: string[] } {
  const { days, unknownFoods } = sumDays(plan, foods);
  return { days: days.map(({ day, sum }) => ({ day, totals: roundTotals(sum) })), unknownFoods };
}

/** Daily totals of a plan from the food data, and how far each day strays from the targets. */
export function evaluatePlan(
  plan: DietPlan,
  foods: Map<string, Food>,
  targets: Targets,
  tolerances: Tolerances,
): { days: DayEvaluation[]; unknownFoods: string[]; withinTolerance: boolean } {
  const { days: sums, unknownFoods } = sumDays(plan, foods);
  const days = sums.map(({ day, sum }) => {
    const raw: Totals = {
      kcal: pct(sum.kcal, targets.targetKcal),
      proteinG: pct(sum.proteinG, targets.proteinG),
      carbsG: pct(sum.carbsG, targets.carbsG),
      fatG: pct(sum.fatG, targets.fatG),
    };
    const withinTolerance =
      Math.abs(raw.kcal) <= tolerances.kcalTolerancePct &&
      MACROS.every((m) => Math.abs(raw[m]) <= tolerances.macroTolerancePct);
    return { day, totals: roundTotals(sum), deviationPct: roundTotals(raw), withinTolerance };
  });
  return { days, unknownFoods, withinTolerance: unknownFoods.length === 0 && days.every((d) => d.withinTolerance) };
}

/** Units of the shopping list: only for a food with the weight of one piece. */
export type ShoppingItem = { ref: FoodRef; name: string; grams: number; units?: number };

/**
 * Whole pieces in some grams of a food counted by units, rounded to the nearest (110 g of 50 g eggs
 * are 2). null without the weight of a piece or when it is less than one: grams say it better.
 */
export function approxUnits(grams: number, unitWeightG: number | null): number | null {
  if (unitWeightG === null || unitWeightG <= 0) return null;
  const units = Math.round(grams / unitWeightG);
  return units >= 1 ? units : null;
}
export type ShoppingSection = { section: string; items: ShoppingItem[] };

/**
 * Grams of each food bought in the week. A cooked food is bought as its raw food, converted with
 * the author's cooked yield; if the raw food is not in the list, it is bought as it is.
 */
export function buildShoppingList(
  plan: DietPlan,
  foods: Map<string, Food>,
  rawFoodOf: (name: string) => Food | null,
): ShoppingSection[] {
  const totals = new Map<string, { food: Food; grams: number }>();
  for (const item of plan.days.flatMap((d) => d.meals.flatMap((m) => m.items))) {
    const food = foods.get(item.food);
    if (food === undefined) continue;
    const raw = food.rawFood === null ? null : rawFoodOf(food.rawFood.name);
    const bought = raw ?? food;
    const grams = raw === null || food.rawFood === null ? item.grams : item.grams / food.rawFood.cookedYield;
    const entry = totals.get(bought.ref) ?? { food: bought, grams: 0 };
    entry.grams += grams;
    totals.set(bought.ref, entry);
  }
  const sections = new Map<string, ShoppingItem[]>();
  for (const { food, grams } of totals.values()) {
    const section = food.shopSection ?? "Otros";
    const items = sections.get(section) ?? [];
    // Pieces are bought whole: the week's grams over one piece, rounded up.
    const units = food.unitWeightG === null || food.unitWeightG <= 0 ? null : Math.ceil(grams / food.unitWeightG - 1e-9);
    items.push({ ref: food.ref, name: food.name, grams: Math.ceil(grams - 1e-9), ...(units === null ? {} : { units }) });
    sections.set(section, items);
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "es");
  return [...sections.entries()]
    .map(([section, items]) => ({ section, items: items.sort(byName) }))
    .sort((a, b) => a.section.localeCompare(b.section, "es"));
}

/** Weekly cost of a shopping list; foods without a price are named and make the total partial. */
export function estimateCost(
  list: ShoppingSection[],
  pricePerKg: Map<string, number | null>,
): { totalEur: number; partial: boolean; unpriced: string[] } {
  let total = 0;
  const unpriced: string[] = [];
  for (const item of list.flatMap((s) => s.items)) {
    const price = pricePerKg.get(item.ref);
    if (price === null || price === undefined) unpriced.push(item.name);
    else total += (item.grams / 1000) * price;
  }
  return { totalEur: round2(total), partial: unpriced.length > 0, unpriced };
}

export type Alternative = {
  ref: FoodRef;
  name: string;
  grams: number;
  deviationPct: Omit<Totals, "kcal">;
  withinTolerance: boolean;
};

/**
 * Alternatives come only from the author's exchange group (the caller passes those candidates).
 * Grams are set to match the original's calories; each macro's deviation is reported against
 * the original (a macro under 1 g is compared against 1 g).
 */
export function findAlternatives(input: {
  original: Food;
  grams: number;
  candidates: Food[];
  exclusions: string[];
  macroTolerancePct: number;
}): Alternative[] {
  const { original, grams, candidates, exclusions, macroTolerancePct } = input;
  const target = itemTotals(original, grams);

  return candidates
    .filter((food) => food.ref !== original.ref && food.per100g.kcal > 0 && !isExcludedFood(food, exclusions))
    .map((food) => {
      const altGrams = Math.round((target.kcal / food.per100g.kcal) * 100);
      const alt = itemTotals(food, altGrams);
      const deviationPct = {
        proteinG: macroDeviation(alt.proteinG, target.proteinG),
        carbsG: macroDeviation(alt.carbsG, target.carbsG),
        fatG: macroDeviation(alt.fatG, target.fatG),
      };
      const withinTolerance = MACROS.every((m) => Math.abs(deviationPct[m]) <= macroTolerancePct);
      return { ref: food.ref, name: food.name, grams: altGrams, deviationPct, withinTolerance };
    })
    .sort((a, b) => worst(a) - worst(b));
}

/** Deviation of a macro from the original's, in %; both under 1 g count as equal. */
function macroDeviation(alternative: number, original: number): number {
  if (alternative < 1 && original < 1) return 0;
  return round1(pct(alternative, Math.max(original, 1)));
}

const worst = (a: Alternative) => Math.max(...MACROS.map((m) => Math.abs(a.deviationPct[m])));

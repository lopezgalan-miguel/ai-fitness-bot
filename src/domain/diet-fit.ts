import { itemTotals, evaluatePlan, type DietPlan, type Targets, type Tolerances } from "./diet.ts";
import type { FoodGroup } from "./food-groups.ts";
import type { Food } from "./foods.ts";
import { dailyMaxOf, familyOf, portionOf, rawGrams } from "./portions.ts";

/** A portion never leaves this share of what the dietitian proposed, nor what is normally eaten (portions.ts). */
const MIN_SCALE = 0.6;
const MAX_SCALE = 1.6;
/** How much moving a portion costs next to missing a target: small, so that targets win. */
const STAY = 0.002;
const PASSES = 400;
/**
 * The fit stops at this share of the tolerance: it moves the menu as little as it can, not to the exact figure.
 * Tight for the calories (a week at the edge of the margin would eat half of a small surplus), and
 * looser only on the days where the tight one leaves another figure outside.
 */
const KCAL_BANDS = [0.2, 0.45, 0.7] as const;
const MACRO_BAND = 0.7;
/** How far a deviation is outside the band; 0 inside. */
const outside = (gap: number, band: number) => Math.sign(gap) * Math.max(0, Math.abs(gap) - band);

/** Their grams are the frequency the menu must keep, or come in whole pieces or servings. */
const FIXED: readonly FoodGroup[] = ["vegetables", "fruit", "eggs", "protein_powder", "sweets"];
const isFixed = (food: Food) => food.foodGroup !== null && FIXED.includes(food.foodGroup);

/** How far the grams proposed for a food may move, as a share of them. */
function limitsOf(food: Food, grams: number): { low: number; high: number } {
  const portion = portionOf(food);
  if (portion === null) return { low: MIN_SCALE, high: MAX_SCALE };
  const scale = (food.rawFood?.cookedYield ?? 1) / grams;
  return {
    low: Math.min(1, Math.max(MIN_SCALE, portion.min * scale)),
    high: Math.max(1, Math.min(MAX_SCALE, portion.max * scale)),
  };
}

const roundGrams = (grams: number) => (grams >= 20 ? Math.round(grams / 5) * 5 : Math.max(1, Math.round(grams)));

/**
 * Moves the grams of the days outside tolerance towards the targets, without changing the menu:
 * least squares over what is outside the margin, with each portion within its limits. Days already within tolerance are left
 * as they are. A menu too far from the targets stays outside, and the caller rejects it.
 */
export function fitPlan(
  plan: DietPlan,
  foods: Map<string, Food>,
  targets: Targets,
  tolerances: Tolerances,
): { plan: DietPlan; adjusted: boolean } {
  const within = new Map(evaluatePlan(plan, foods, targets, tolerances).days.map((d) => [d.day, d.withinTolerance]));
  const goal = [targets.targetKcal, targets.proteinG, targets.carbsG, targets.fatG];
  if (goal.some((value) => value <= 0) || [...within.values()].every(Boolean)) return { plan, adjusted: false };

  const fitDay = (day: DietPlan["days"][number], kcalBand: number) => {
    const bands = goal.map((_, m) => (m === 0 ? kcalBand * tolerances.kcalTolerancePct : MACRO_BAND * tolerances.macroTolerancePct) / 100);
    const items = day.meals.flatMap((meal) => meal.items);
    // Each item's share of every target, at the proposed grams.
    const shares = items.map(({ food: ref, grams }) => {
      const food = foods.get(ref);
      if (food === undefined) return [0, 0, 0, 0];
      const t = itemTotals(food, grams);
      return [t.kcal, t.proteinG, t.carbsG, t.fatG].map((value, m) => value / (goal[m] as number));
    });
    const movable = items.map(({ food: ref }) => {
      const food = foods.get(ref);
      return food !== undefined && !isFixed(food);
    });
    const limits = items.map(({ food: ref, grams }) => {
      const food = foods.get(ref);
      if (food === undefined) return { low: 1, high: 1 };
      const { low, high } = limitsOf(food, grams);
      const dailyMax = dailyMaxOf(food);
      if (dailyMax === null) return { low, high };
      const inDay = items.reduce((sum, item) => {
        const other = foods.get(item.food);
        return other !== undefined && familyOf(other) === familyOf(food) ? sum + rawGrams(other, item.grams) : sum;
      }, 0);
      return { low, high: Math.max(1, Math.min(high, dailyMax / inDay)) };
    });
    const scale = items.map(() => 1);
    const gap = goal.map((_, m) => shares.reduce((sum, share) => sum + (share[m] as number), 0) - 1);
    for (let pass = 0; pass < PASSES; pass++) {
      for (const [i, share] of shares.entries()) {
        if (!movable[i]) continue;
        const current = scale[i] as number;
        const slope = share.reduce((sum, s, m) => sum + s * outside(gap[m] as number, bands[m] as number), 0) + STAY * (current - 1);
        const curve = share.reduce((sum, s) => sum + s * s, 0) + STAY;
        const { low, high } = limits[i] as { low: number; high: number };
        const next = Math.min(high, Math.max(low, current - slope / curve));
        share.forEach((s, m) => {
          gap[m] = (gap[m] as number) + s * (next - current);
        });
        scale[i] = next;
      }
    }
    let index = 0;
    const meals = day.meals.map((meal) => ({
      ...meal,
      items: meal.items.map((item) => {
        const i = index++;
        return movable[i] ? { ...item, grams: roundGrams(item.grams * (scale[i] as number)) } : item;
      }),
    }));
    return { ...day, meals };
  };
  const days = plan.days.map((day) => {
    if (within.get(day.day)) return day;
    const fitted = KCAL_BANDS.map((band) => fitDay(day, band));
    const fits = (d: typeof day) => evaluatePlan({ ...plan, days: [d] }, foods, targets, tolerances).days.every((e) => e.withinTolerance);
    return fitted.find(fits) ?? (fitted.at(-1) as typeof day);
  });
  return { plan: { ...plan, days }, adjusted: true };
}

/** The portions the code moved by 15 % or more, to tell the dietitian: «mon Patata cruda 200→260 g». */
export function gramChanges(proposed: DietPlan, stored: DietPlan, foods: Map<string, Food>): string[] {
  return proposed.days.flatMap(({ day, meals }, d) =>
    meals.flatMap((meal, m) =>
      meal.items.flatMap(({ food, grams }, i) => {
        const now = stored.days[d]?.meals[m]?.items[i]?.grams ?? grams;
        return Math.abs(now - grams) / grams < 0.15 ? [] : [`${day} ${foods.get(food)?.name ?? food} ${grams}→${now} g`];
      }),
    ),
  );
}

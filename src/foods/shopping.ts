import { buildShoppingList, estimateCost, type DietPlan, type ShoppingSection } from "../domain/diet.ts";
import type { Food } from "../domain/foods.ts";
import type { FoodsRepo } from "../storage/repos/foods-repo.ts";
import type { PriceResolver } from "./prices.ts";

export type ShoppingDeps = { foods: FoodsRepo; prices: PriceResolver };
export type PlanShopping = { sections: ShoppingSection[]; cost: ReturnType<typeof estimateCost> };

/** The foods of a diet plan that the data knows, by reference. */
export function planFoods(foods: FoodsRepo, plan: DietPlan): Map<string, Food> {
  const known = new Map<string, Food>();
  for (const item of plan.days.flatMap((d) => d.meals.flatMap((m) => m.items))) {
    const food = foods.getByRef(item.food);
    if (food !== null) known.set(item.food, food);
  }
  return known;
}

/**
 * The weekly shopping list of a plan (cooked foods bought raw, by the author's list) and its
 * approximate cost, with the price of each food from the price resolver.
 */
export async function planShopping(deps: ShoppingDeps, plan: DietPlan, foods: Map<string, Food>): Promise<PlanShopping> {
  const rawFoodOf = (name: string) => deps.foods.findOwn(name, 1)[0] ?? null;
  const sections = buildShoppingList(plan, foods, rawFoodOf);
  const prices = new Map<string, number | null>();
  for (const item of sections.flatMap((s) => s.items)) {
    const food = deps.foods.getByRef(item.ref);
    prices.set(item.ref, food === null ? null : ((await deps.prices.priceOf(food))?.pricePerKg ?? null));
  }
  return { sections, cost: estimateCost(sections, prices) };
}

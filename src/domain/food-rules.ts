import { DAYS, type Day, type DietPlan } from "./diet.ts";
import { GROUP_LABELS, type FoodGroup } from "./food-groups.ts";
import { foodKey, isExcludedFood, type Food } from "./foods.ts";
import { dailyMaxOf, defaultFamily, familyOf, portionOf, rawGrams as rawGramsOf } from "./portions.ts";

export { defaultFamily };

/**
 * A frequency a weekly menu must keep. `grams` adds up the grams of the groups, `meals` counts the
 * meals that carry at least `servingG` of them and `distinct` counts different foods. Grams are
 * those of the raw food: a cooked own food is converted with its yield.
 */
export type FoodRule = {
  label: string;
  groups: readonly FoodGroup[];
  per: "day" | "week";
  measure: "grams" | "meals" | "distinct";
  servingG?: number;
  min?: number;
  max?: number;
  /** The maximum for someone who eats neither meat nor fish. */
  maxWithoutMeat?: number;
};

export type FoodRules = {
  frequencies: readonly FoodRule[];
  /** The same starchy food (its family: pasta, rice) on no more days than this. */
  maxDaysPerStarch: number;
  /** Families that may be eaten every day: bread and breakfast oats. */
  dailyStarches: readonly string[];
  /** The same legume (lentils, tofu) on no more days than this. */
  maxDaysPerLegume: number;
  /** Other families with a limit of days: cheese. */
  maxDaysPerFamily: Readonly<Record<string, number>>;
  /** Of the carbohydrate from cereals, tubers and legumes, the most that may be refined, in %. */
  maxRefinedCarbsPct: number;
};

/**
 * The dietitian's frequencies, enforced by code. Sources and reasons are in
 * knowledge/criterios-nutricion.md: change both together.
 */
export const FOOD_RULES: FoodRules = {
  frequencies: [
    { label: "Verduras (3 raciones de 150 g)", groups: ["vegetables"], per: "day", measure: "grams", min: 450 },
    { label: "Fruta (2 raciones de 120 g)", groups: ["fruit"], per: "day", measure: "grams", min: 240 },
    { label: "Aceite de oliva", groups: ["olive_oil"], per: "day", measure: "meals", servingG: 3, min: 1 },
    { label: "Lácteos", groups: ["dairy"], per: "day", measure: "meals", servingG: 30, max: 3 },
    { label: "Cantidad de lácteos (3 raciones de 250 g)", groups: ["dairy"], per: "day", measure: "grams", max: 750 },
    { label: "Ave o conejo en el mismo día", groups: ["poultry"], per: "day", measure: "meals", servingG: 30, max: 1 },
    { label: "Patata o boniato en el mismo día", groups: ["tubers"], per: "day", measure: "meals", servingG: 50, max: 1 },
    { label: "Legumbres", groups: ["legumes"], per: "week", measure: "meals", servingG: 40, min: 4 },
    { label: "Pescado y marisco", groups: ["white_fish", "oily_fish", "seafood"], per: "week", measure: "meals", servingG: 60, min: 3 },
    { label: "Pescado blanco", groups: ["white_fish"], per: "week", measure: "meals", servingG: 30, max: 3 },
    { label: "Pescado azul", groups: ["oily_fish"], per: "week", measure: "meals", servingG: 30, min: 1, max: 2 },
    { label: "Ave y conejo", groups: ["poultry"], per: "week", measure: "meals", servingG: 30, max: 3 },
    { label: "Carne roja y procesada", groups: ["red_meat", "processed_meat"], per: "week", measure: "meals", servingG: 30, max: 2 },
    { label: "Carne procesada", groups: ["processed_meat"], per: "week", measure: "meals", servingG: 10, max: 1 },
    { label: "Huevos y claras", groups: ["eggs"], per: "week", measure: "meals", servingG: 30, max: 4, maxWithoutMeat: 7 },
    { label: "Frutos secos", groups: ["nuts"], per: "week", measure: "meals", servingG: 15, min: 3 },
    { label: "Azúcares y dulces", groups: ["sweets"], per: "week", measure: "meals", servingG: 1, max: 3 },
    { label: "Verduras distintas", groups: ["vegetables"], per: "week", measure: "distinct", min: 6 },
    { label: "Frutas distintas", groups: ["fruit"], per: "week", measure: "distinct", min: 3 },
  ],
  maxDaysPerStarch: 3,
  dailyStarches: ["pan", "avena"],
  maxDaysPerLegume: 3,
  maxDaysPerFamily: { queso: 4 },
  maxRefinedCarbsPct: 50,
};

const DAY_NAMES: Record<Day, string> = {
  mon: "lunes",
  tue: "martes",
  wed: "miércoles",
  thu: "jueves",
  fri: "viernes",
  sat: "sábado",
  sun: "domingo",
};
const STARCHES: readonly FoodGroup[] = ["whole_grains", "refined_grains", "tubers"];
const CARB_SOURCES: readonly FoodGroup[] = [...STARCHES, "legumes"];

/** Exclusions said by group and not by food («pescado», «frutos secos»). */
const EXCLUDED_GROUP: Partial<Record<FoodGroup, RegExp>> = {
  poultry: /\bcarnes?\b(?! rojas?| procesadas?)|\baves?\b|\bvegetarian|\bvegan/,
  red_meat: /\bcarnes?\b(?! blancas?| procesadas?)|\bvegetarian|\bvegan/,
  processed_meat: /\bcarnes?\b(?! blancas?| rojas?)|\bembutidos?\b|\bvegetarian|\bvegan/,
  eggs: /\bvegan/,
  dairy: /\blacteos?\b|\blactosa\b|\bvegan/,
  white_fish: /\bpescados?\b(?! azul)|\bvegetarian|\bvegan/,
  oily_fish: /\bpescados?\b(?! blanco)|\bvegetarian|\bvegan/,
  seafood: /\bmariscos?\b|\bvegetarian|\bvegan/,
  legumes: /\blegumbres?\b/,
  nuts: /\bfrutos secos\b/,
  fruit: /\bfrutas?\b/,
};

/**
 * Groups the user does not eat, which no diet may carry and no minimum may demand: excluded by their name, or because
 * every food of the group in the catalogue is excluded. A group with no foods is not excluded.
 */
export function excludedGroups(exclusions: string[], preferences: string[], catalogue: Food[]): Set<FoodGroup> {
  const excluded = exclusions.map(foodKey).filter((key) => key !== "");
  const diet = preferences.map(foodKey).filter((key) => /\b(vegetarian|vegan)/.test(key));
  const groups = new Set<FoodGroup>();
  for (const [group, pattern] of Object.entries(EXCLUDED_GROUP)) {
    if ([...excluded, ...diet].some((key) => pattern.test(key))) groups.add(group as FoodGroup);
  }
  const all = new Set(catalogue.flatMap((food) => (food.foodGroup === null ? [] : [food.foodGroup])));
  const allowed = new Set(catalogue.filter((food) => !isExcludedFood(food, exclusions)).map((food) => food.foodGroup));
  for (const group of all) if (!allowed.has(group)) groups.add(group);
  return groups;
}

/** Protein powder whatever it is called: by its name or because almost all of it is protein. */
export function looksLikeProteinPowder(food: { name: string; sourceName: string | null; per100g: { proteinG: number } }): boolean {
  const names = [food.name, food.sourceName ?? ""].map(foodKey).join(" ");
  return food.per100g.proteinG > 65 || /\b(whey|protein powder|proteina en polvo|suero de leche en polvo|batido de proteinas?)\b/.test(names);
}

type Entry = { day: Day; meal: string; food: Food; rawGrams: number; carbsG: number };

function entriesOf(plan: DietPlan, foods: Map<string, Food>): Entry[] {
  return plan.days.flatMap(({ day, meals }) =>
    meals.flatMap((meal, index) =>
      meal.items.flatMap(({ food: ref, grams }) => {
        const food = foods.get(ref);
        if (food === undefined) return [];
        const rawGrams = rawGramsOf(food, grams);
        return [{ day, meal: `${day}:${index}`, food, rawGrams, carbsG: (food.per100g.carbsG * grams) / 100 }];
      }),
    ),
  );
}

/** Raw and cooked versions are the same food. */
const identityOf = (food: Food) => foodKey(food.rawFood?.name ?? food.name);

/** On how many days a food may appear, and the name that counts; null without a limit. */
function repeatLimit(food: Food, rules: FoodRules): { name: string; max: number } | null {
  if (food.foodGroup === null) return null;
  const family = familyOf(food);
  const own = rules.maxDaysPerFamily[family];
  if (own !== undefined) return { name: family, max: own };
  if (food.foodGroup === "legumes") return { name: food.rawFood?.name ?? food.name, max: rules.maxDaysPerLegume };
  if (!STARCHES.includes(food.foodGroup) || rules.dailyStarches.includes(family)) return null;
  return { name: family, max: rules.maxDaysPerStarch };
}

function measure(rule: FoodRule, entries: Entry[]): number {
  const own = entries.filter(({ food }) => food.foodGroup !== null && rule.groups.includes(food.foodGroup));
  if (rule.measure === "grams") return Math.round(own.reduce((sum, e) => sum + e.rawGrams, 0));
  if (rule.measure === "distinct") return new Set(own.map(({ food }) => identityOf(food))).size;
  const byMeal = new Map<string, number>();
  for (const e of own) byMeal.set(e.meal, (byMeal.get(e.meal) ?? 0) + e.rawGrams);
  return [...byMeal.values()].filter((grams) => grams >= (rule.servingG ?? 0)).length;
}

const min0 = (rule: FoodRule) => rule.min !== undefined && rule.servingG !== undefined;

const UNITS = { grams: " g", meals: " comidas", distinct: "" } as const;

/**
 * Every frequency a weekly menu breaks, in Spanish and with its figure, so that the dietitian can
 * fix them all at once. Empty: the menu keeps them. Foods must be classified (`unclassified`).
 */
export function checkFoodRules(input: {
  plan: DietPlan;
  foods: Map<string, Food>;
  rules: FoodRules;
  excluded: ReadonlySet<FoodGroup>;
  /** Only when the user's profile asks for it: then, one serving a day at most. */
  allowProteinPowder: boolean;
}): string[] {
  const { plan, foods, rules, excluded, allowProteinPowder } = input;
  const entries = entriesOf(plan, foods);
  const problems: string[] = [];
  const powder: FoodRule = {
    label: allowProteinPowder ? "Proteína en polvo" : "Proteína en polvo (el perfil no la pide: usa comida)",
    groups: ["protein_powder"],
    per: allowProteinPowder ? "day" : "week",
    measure: "meals",
    servingG: 1,
    max: allowProteinPowder ? 1 : 0,
  };
  const noMeat = (["poultry", "red_meat", "white_fish", "oily_fish"] as const).every((group) => excluded.has(group));
  for (const rule of [...rules.frequencies, powder]) {
    const max = noMeat ? (rule.maxWithoutMeat ?? rule.max) : rule.max;
    // A meal with less than a serving does not count: say it, or «0 comidas» makes no sense.
    const serving = rule.measure === "meals" && min0(rule) ? ` de ${rule.servingG} g o más` : "";
    const min = rule.groups.every((group) => excluded.has(group)) ? undefined : rule.min;
    const unit = UNITS[rule.measure];
    const periods =
      rule.per === "week"
        ? [{ name: "en la semana", value: measure(rule, entries) }]
        : DAYS.map((day) => ({ name: DAY_NAMES[day], value: measure(rule, entries.filter((e) => e.day === day)) }));
    const low = periods.filter(({ value }) => min !== undefined && value < min);
    const high = periods.filter(({ value }) => max !== undefined && value > max);
    const list = (broken: typeof periods) => broken.map(({ name, value }) => `${name} ${value}${unit}`).join(", ");
    const per = rule.per === "day" ? " al día" : "";
    if (low.length > 0) problems.push(`${rule.label}: mínimo ${min}${unit}${serving}${per}; ${list(low)}.`);
    if (high.length > 0) problems.push(`${rule.label}: máximo ${max}${unit}${per}; ${list(high)}.`);
  }

  const repeated = new Map<string, { days: Set<Day>; max: number }>();
  for (const { food, day } of entries) {
    const limit = repeatLimit(food, rules);
    if (limit === null) continue;
    const entry = repeated.get(limit.name) ?? { days: new Set<Day>(), max: limit.max };
    entry.days.add(day);
    repeated.set(limit.name, entry);
  }
  for (const [name, { days, max }] of repeated) {
    if (days.size > max) problems.push(`Variedad: ${name} aparece ${days.size} días; máximo ${max}. Alterna con otros alimentos de la misma función.`);
  }

  const large = entries.flatMap((e) => {
    const max = portionOf(e.food)?.max;
    return max === undefined || Math.round(e.rawGrams) <= max ? [] : [`${DAY_NAMES[e.day]} ${e.food.name} ${Math.round(e.rawGrams)} g (máximo ${max})`];
  });
  if (large.length > 0) problems.push(`Raciones demasiado grandes, en crudo: ${large.join(", ")}. Reparte en otra comida o añade otro alimento.`);

  const byDay = new Map<string, { day: Day; name: string; grams: number; max: number }>();
  for (const { food, day, rawGrams } of entries) {
    const max = dailyMaxOf(food);
    if (max === null) continue;
    const key = `${day}:${familyOf(food)}`;
    byDay.set(key, { day, name: food.name, max, grams: (byDay.get(key)?.grams ?? 0) + rawGrams });
  }
  const tooMuch = [...byDay.values()].filter(({ grams, max }) => Math.round(grams) > max);
  if (tooMuch.length > 0) {
    const list = tooMuch.map(({ day, name, grams, max }) => `${DAY_NAMES[day]} ${name} ${Math.round(grams)} g (máximo ${max})`).join(", ");
    problems.push(`Demasiado de un mismo alimento en el día: ${list}. Cambia una de las tomas por otro alimento.`);
  }

  const carbs = entries.filter(({ food }) => food.foodGroup !== null && CARB_SOURCES.includes(food.foodGroup));
  const total = carbs.reduce((sum, e) => sum + e.carbsG, 0);
  const refined = carbs.filter(({ food }) => food.foodGroup === "refined_grains").reduce((sum, e) => sum + e.carbsG, 0);
  const refinedPct = total === 0 ? 0 : (refined / total) * 100;
  if (refinedPct > rules.maxRefinedCarbsPct) {
    problems.push(
      `Calidad de los hidratos: el ${Math.round(refinedPct)} % de los hidratos de cereales, tubérculos y legumbres es de ` +
        `${GROUP_LABELS.refined_grains}; máximo ${rules.maxRefinedCarbsPct} %.`,
    );
  }
  return problems;
}

/** In how many meals of the week each group appears, to sum the menu up without counting by hand. */
export function mealsPerWeek(plan: DietPlan, foods: Map<string, Food>): Record<string, number> {
  const meals = new Map<string, Set<string>>();
  for (const { food, meal } of entriesOf(plan, foods)) {
    if (food.foodGroup === null) continue;
    const label = GROUP_LABELS[food.foodGroup];
    meals.set(label, (meals.get(label) ?? new Set()).add(meal));
  }
  return Object.fromEntries([...meals].map(([label, set]) => [label, set.size]));
}

/** Foods of a plan without a group: until they have one, no frequency can be checked. */
export function unclassified(foods: Iterable<Food>): Food[] {
  return [...foods].filter((food) => food.foodGroup === null);
}

import { tool } from "ai";
import { z } from "zod";
import type { Criteria, Range } from "../../../domain/criteria.ts";
import { localIsoDate } from "../../../domain/dates.ts";
import {
  dietPlanSchema,
  evaluatePlan,
  findAlternatives,
  type DietPlan,
  type Targets,
} from "../../../domain/diet.ts";
import { fitPlan, gramChanges } from "../../../domain/diet-fit.ts";
import { CARB_KIND, FOOD_GROUPS, GROUP_LABELS, type FoodGroup } from "../../../domain/food-groups.ts";
import { checkFoodRules, mealsPerWeek, excludedGroups, looksLikeProteinPowder, unclassified, type FoodRules } from "../../../domain/food-rules.ts";
import { foodKey, isExcludedFood, per100gSchema, type Food } from "../../../domain/foods.ts";
import { calculateRequirements, type NutritionChoice, type NutritionSettings } from "../../../domain/nutrition.ts";
import { missingNutrition, missingPrice, toPer100g, toPricePerKg } from "../../../domain/web-facts.ts";
import { onboardingStatus } from "../../../domain/onboarding.ts";
import type { FoodLookup } from "../../../foods/lookup.ts";
import { planFoods, planShopping, type PlanShopping } from "../../../foods/shopping.ts";
import type { PriceResolver } from "../../../foods/prices.ts";
import type { WebSearchSource } from "../../../web/search.ts";
import type { Logger } from "../../../logger.ts";
import type { FoodPricesRepo } from "../../../storage/repos/food-prices-repo.ts";
import type { FoodsRepo } from "../../../storage/repos/foods-repo.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import type { PlansRepo, StoredPlan } from "../../../storage/repos/plans-repo.ts";
import type { ProgressSource } from "../../../progress/progress-source.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { ToolResult } from "../../shared/types.ts";
import { webSearchTools, type WebSession } from "../../shared/web-search.ts";
import { mealTools } from "./meals.ts";

export type DietitianToolDeps = {
  /** Web search, null without a key: required so that the app cannot forget to connect it. */
  webSearch: WebSearchSource | null;
  profiles: ProfileRepo;
  goalPhases: GoalPhasesRepo;
  goals: GoalsRepo;
  foods: FoodsRepo;
  plans: PlansRepo;
  /** The user's meals: logged pending, confirmed by the manager with the user's yes. */
  meals: MealsRepo;
  /** Weights and measurements: their evolution goes in the context. */
  progress: ProgressSource;
  lookup: FoodLookup;
  prices: PriceResolver;
  /** Prices saved by chat: the user's, and estimates from the web. */
  foodPrices: FoodPricesRepo;
  /** The web search of the request in course; none without a search key. */
  web?: WebSession | null;
  /** null while config/criteria.json is missing or invalid. */
  criteria: Criteria | null;
  /** The weekly frequencies every diet must keep. Required, so that the app cannot forget them; null only in tests. */
  foodRules: FoodRules | null;
  logger: Logger;
  timezone: string;
  now: () => Date;
  /** The user accepted a generic diet although the interview is not complete. Per request. */
  generic?: boolean;
};

/**
 * What a stored diet plan holds: the menu and the targets it was checked against. `generic`: made
 * before the interview was complete, with the user's yes. `energy`, `settings` and `settingsReason`:
 * the phase type, the values used (each inside its healthy range when saved) and why the dietitian
 * chose them. The optional fields are absent in older plans.
 */
export type StoredDietPlan = {
  plan: DietPlan;
  targets: Targets;
  phase: string;
  generic?: boolean;
  energy?: string;
  /** The TDEE the targets came from, to check the deficit in kcal later. */
  tdee?: number;
  settings?: NutritionSettings;
  settingsReason?: string;
};

const choiceSchema = z
  .object({
    energyPct: z.number().optional(),
    proteinGPerKg: z.number().optional(),
    fatPctOfCalories: z.number().optional(),
  })
  .strict();

const MISSING_CRITERIA =
  "Faltan los criterios profesionales (config/criteria.json): no puedo calcular requerimientos ni validar planes. " +
  "Díselo al manager.";

function logged<T extends object>(deps: DietitianToolDeps, name: string, result: ToolResult<T>, extra: object = {}) {
  deps.logger.info("tool_called", { tool: name, ok: result.ok, ...extra });
  return result;
}

function failed(deps: DietitianToolDeps, name: string, error: unknown, message: string) {
  deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
  return { ok: false as const, error: message };
}

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");

type RequirementsView = Targets & {
  phase: string;
  energy: string;
  bmr: number;
  bmrFormula: string;
  tdee: number;
  activityFactor: number;
  settings: NutritionSettings;
  /** The author's healthy ranges for this phase: the dietitian chooses inside them. */
  ranges: { energyPct: Range | null; proteinGPerKg: Range; fatPctOfCalories: Range };
};

function requirements(deps: DietitianToolDeps, choice: unknown = undefined): ToolResult<RequirementsView> {
  if (deps.criteria === null) return { ok: false, error: MISSING_CRITERIA };
  const parsedChoice = choiceSchema.optional().safeParse(choice);
  if (!parsedChoice.success) return { ok: false, error: `Valores no válidos. ${issuesOf(parsedChoice.error)}` };
  const phases = deps.goalPhases.get();
  const phase = phases === null ? undefined : phases.phases[phases.activePhase];
  // A generic diet, accepted by the user before the phases are agreed, keeps the weight.
  const generic = deps.generic === true && phase?.energy === undefined;
  if (phases === null && !generic) return { ok: false, error: "No hay fases del objetivo: el manager debe acordarlas antes." };
  const energy = generic ? "maintenance" : phase?.energy;
  const result = calculateRequirements({
    profile: deps.profiles.get() ?? {},
    energy,
    criteria: deps.criteria,
    settings: parsedChoice.data as NutritionChoice | undefined,
    today: localIsoDate(deps.now(), deps.timezone),
  });
  if (!result.ok) return result;
  const { age: _age, ...numbers } = result;
  const { calorieDeficitPct, calorieSurplusPct, proteinGPerKg, fatPctOfCalories } = deps.criteria.nutrition;
  const ranges = {
    energyPct: energy === "deficit" ? calorieDeficitPct : energy === "surplus" ? calorieSurplusPct : null,
    proteinGPerKg,
    fatPctOfCalories,
  };
  if (generic) return { ...numbers, ranges, phase: "Genérica (mantenimiento)", energy: "maintenance" };
  return { ...numbers, ranges, phase: phase?.name ?? "", energy: phase?.energy ?? "" };
}

export function calculateRequirementsTool(deps: DietitianToolDeps, input: { settings?: unknown } = {}): ToolResult<RequirementsView> {
  try {
    return logged(deps, "calculate_requirements", requirements(deps, input.settings));
  } catch (error) {
    return failed(deps, "calculate_requirements", error, "No se pudieron calcular los requerimientos.");
  }
}

const foodsOf = (deps: DietitianToolDeps, plan: DietPlan) => planFoods(deps.foods, plan);
const shoppingAndCost = (deps: DietitianToolDeps, plan: DietPlan, foods: Map<string, Food>) => planShopping(deps, plan, foods);

/** A food the user does not eat, by its name or by its whole group («carne», «lactosa», vegetarian). */
const isOffMenu = (food: Food, exclusions: string[], excluded: ReadonlySet<FoodGroup>) =>
  isExcludedFood(food, exclusions) || (food.foodGroup !== null && excluded.has(food.foodGroup));

/** What the profile changes in the frequencies: the groups the user does not eat and the protein powder they ask for. */
function dietLimits(deps: DietitianToolDeps): { excluded: Set<FoodGroup>; allowProteinPowder: boolean } {
  const profile = deps.profiles.get();
  const wishes = [...(profile?.foodPreferences ?? []), profile?.otherNotes ?? ""].map(foodKey);
  const asksPowder = wishes.some(
    (wish) =>
      /\b(batidos?|proteina en polvo|whey)\b/.test(wish) &&
      !/\b(sin|no|ni|nada de|evitar?|odi[ao]|quitar?)\b[^.,;]*\b(batidos?|proteina en polvo|whey)\b/.test(wish),
  );
  return {
    excluded: excludedGroups(profile?.foodExclusions ?? [], profile?.foodPreferences ?? [], deps.foods.listOwn()),
    allowProteinPowder: asksPowder,
  };
}

export type SavePlanResult =
  | {
      ok: true;
      planId: number;
      version: number;
      cost: PlanShopping["cost"];
      webPrices: PlanShopping["webPrices"];
      budgetEur: number | null;
      generic: boolean;
      /** The code moved some grams to meet the targets: the stored plan is not exactly the proposed one. */
      adjustedGrams: boolean;
      /** The portions it moved the most, with the grams before and after. */
      gramChanges: string[];
      /** Totals of each day and meals a week of each food group, of the stored plan. */
      days: ReturnType<typeof evaluatePlan>["days"];
      mealsPerWeek: Record<string, number>;
    }
  | { ok: false; error: string; days?: ReturnType<typeof evaluatePlan>["days"]; frequencies?: string[]; cost?: PlanShopping["cost"] };

/**
 * Checks a diet plan with code and stores it as a new draft version. The code first moves the grams
 * towards the targets; then it checks the daily totals, the weekly frequencies of each food group and
 * the cost against the budget, and a rejection carries everything that fails, to fix it in one go.
 */
export async function savePlan(
  deps: DietitianToolDeps,
  input: { plan: unknown; reason: unknown; settings?: unknown; settingsReason?: unknown },
  onDraftSaved?: (planId: number) => void,
): Promise<SavePlanResult> {
  const log = (result: SavePlanResult, reason?: string) => {
    deps.logger.info("tool_called", { tool: "save_plan", ok: result.ok, ...(reason ? { reason } : {}) });
    return result;
  };
  const parsed = dietPlanSchema.safeParse(input.plan);
  if (!parsed.success) return log({ ok: false, error: `Plan no válido. ${issuesOf(parsed.error)}` }, "invalid_input");
  const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? input.reason.trim() : "Sin motivo";
  try {
    const status = onboardingStatus({
      profile: deps.profiles.get(),
      phases: deps.goalPhases.get(),
      goals: deps.goals.listCurrent(),
      criteriaAvailable: deps.criteria !== null,
    });
    if (!status.complete && deps.generic !== true) {
      return log(
        {
          ok: false,
          error:
            `La entrevista con el usuario no está completa (falta: ${status.missing.join("; ")}). No guardes la dieta: ` +
            "responde que el manager debe preguntar al usuario si quiere una dieta genérica mientras tanto.",
        },
        "onboarding",
      );
    }
    const generic = !status.complete;
    const targets = requirements(deps, input.settings);
    if (!targets.ok) return log(targets, "requirements");
    const proposed = parsed.data;
    const foods = foodsOf(deps, proposed);
    const { unknownFoods } = evaluatePlan(proposed, foods, targets, deps.criteria!.nutrition);
    if (unknownFoods.length > 0) {
      return log(
        { ok: false, error: `Alimentos desconocidos: ${unknownFoods.join(", ")}. Búscalos con lookup_food.` },
        "unknown_foods",
      );
    }
    const pending = deps.foodRules === null ? [] : unclassified(foods.values());
    if (pending.length > 0) {
      return log(
        {
          ok: false,
          error:
            `Alimentos sin grupo: ${pending.map((food) => `${food.name} (${food.ref})`).join(", ")}. ` +
            "Clasifícalos con classify_foods y vuelve a guardar.",
        },
        "unclassified",
      );
    }
    const { excluded, allowProteinPowder } = dietLimits(deps);
    const exclusions = deps.profiles.get()?.foodExclusions ?? [];
    const unwanted = [...foods.values()].filter((food) => isOffMenu(food, exclusions, excluded));
    if (unwanted.length > 0) {
      return log(
        {
          ok: false,
          error: `El usuario no come: ${unwanted.map((food) => food.name).join(", ")}. Quítalos de todos los días y vuelve a guardar.`,
        },
        "exclusions",
      );
    }
    // The preparation is free text: it cannot bring back a food the user does not eat.
    const cooked = proposed.days.flatMap(({ day, meals }) =>
      meals
        .filter(({ preparation = "" }) => isExcludedFood({ name: preparation.replace(/[^\p{L}\p{N}]+/gu, " "), aliases: [] }, exclusions))
        .map((meal) => `${meal.name} (${day})`),
    );
    if (cooked.length > 0) {
      return log(
        {
          ok: false,
          error: `La preparación nombra algo que el usuario no come (${exclusions.join(", ")}): ${cooked.join(", ")}. Reescríbela sin nombrarlo.`,
        },
        "exclusions",
      );
    }
    const { plan, adjusted } = fitPlan(proposed, foods, targets, deps.criteria!.nutrition);
    const evaluation = evaluatePlan(plan, foods, targets, deps.criteria!.nutrition);
    const profile = deps.profiles.get();
    const frequencies = deps.foodRules === null ? [] : checkFoodRules({ plan, foods, rules: deps.foodRules, excluded, allowProteinPowder });
    const { cost, webPrices } = await shoppingAndCost(deps, plan, foods);
    const budgetEur = profile?.weeklyFoodBudgetEur ?? null;
    const overBudget = budgetEur !== null && cost.totalEur > budgetEur;
    if (!evaluation.withinTolerance || frequencies.length > 0 || overBudget) {
      const { kcalTolerancePct, macroTolerancePct } = deps.criteria!.nutrition;
      const errors: string[] = [];
      if (frequencies.length > 0) errors.push(`No cumple las frecuencias de alimentos: ${frequencies.join(" ")}`);
      if (!evaluation.withinTolerance) {
        errors.push(
          `Días fuera de tolerancia (±${kcalTolerancePct} % en kcal, ±${macroTolerancePct} % en cada macro), también después ` +
            "de que el código ajuste los gramos. En esos días, añade o quita alimentos ricos en lo que falta o sobra.",
        );
      }
      if (overBudget) {
        errors.push(
          `Supera el presupuesto semanal: ${cost.totalEur} € frente a ${budgetEur} €. Cambia los alimentos caros por ` +
            "otros más baratos que cumplan la misma función (list_foods trae los precios).",
        );
      }
      return log(
        {
          ok: false,
          error: `${errors.join("\n")}\nCorrígelo todo a la vez y vuelve a guardar.`,
          ...(evaluation.withinTolerance ? {} : { days: evaluation.days.filter((d) => !d.withinTolerance) }),
          ...(frequencies.length === 0 ? {} : { frequencies }),
          ...(overBudget ? { cost } : {}),
        },
        frequencies.length > 0 ? "frequencies" : overBudget && evaluation.withinTolerance ? "budget" : "tolerance",
      );
    }
    const content: StoredDietPlan = {
      plan,
      targets: { targetKcal: targets.targetKcal, proteinG: targets.proteinG, carbsG: targets.carbsG, fatG: targets.fatG },
      phase: targets.phase,
      generic,
      energy: targets.energy,
      tdee: targets.tdee,
      settings: targets.settings,
      ...(typeof input.settingsReason === "string" && input.settingsReason.trim() !== ""
        ? { settingsReason: input.settingsReason.trim() }
        : {}),
    };
    const { id, version } = deps.plans.saveDraft("diet", content, reason, deps.now());
    onDraftSaved?.(id);
    return log({ ok: true, planId: id, version, cost, webPrices, budgetEur, generic, adjustedGrams: adjusted, gramChanges: gramChanges(proposed, plan, foods), days: evaluation.days, mealsPerWeek: mealsPerWeek(plan, foods) });
  } catch (error) {
    return failed(deps, "save_plan", error, "No se pudo guardar el plan.");
  }
}

/**
 * The whole catalogue by group, with values and price per kilo, so that the dietitian chooses with
 * everything in sight instead of searching the foods that come to mind. Without the user's exclusions.
 */
export async function listFoods(deps: DietitianToolDeps) {
  try {
    const exclusions = deps.profiles.get()?.foodExclusions ?? [];
    const { excluded } = dietLimits(deps);
    const lines = new Map<FoodGroup | null, string[]>();
    for (const food of deps.foods.listOwn()) {
      if (isOffMenu(food, exclusions, excluded)) continue;
      const bought = boughtFood(deps, food);
      const quote = await deps.prices.priceOf(bought);
      const perKg = quote === null ? null : quote.pricePerKg / (bought.ref === food.ref ? 1 : (food.rawFood?.cookedYield ?? 1));
      const { kcal, proteinG, carbsG, fatG } = food.per100g;
      const line =
        `${food.ref} ${food.name} | ${kcal} kcal P${proteinG} H${carbsG} G${fatG} | ` +
        (perKg === null ? "sin precio" : `${perKg.toFixed(2)} €/kg`) +
        (food.unitWeightG === null ? "" : ` | pieza ${food.unitWeightG} g`);
      lines.set(food.foodGroup, [...(lines.get(food.foodGroup) ?? []), line]);
    }
    const groups = [...FOOD_GROUPS, null].flatMap((group) => {
      const foods = lines.get(group);
      if (foods === undefined) return [];
      if (group === null) return [{ group: "sin clasificar", foods }];
      const carbs = CARB_KIND[group];
      return [{ group: GROUP_LABELS[group], ...(carbs === undefined ? {} : { carbs }), foods }];
    });
    return logged(deps, "list_foods", { ok: true as const, per: "100 g: proteína (P), hidratos (H) y grasa (G)", groups });
  } catch (error) {
    return failed(deps, "list_foods", error, "No se pudo leer el catálogo de alimentos.");
  }
}

const classifySchema = z.object({
  foods: z
    .array(z.object({ food: z.string(), group: z.enum(FOOD_GROUPS), family: z.string().trim().min(1).max(80).optional() }))
    .min(1)
    .max(40),
});

/** Gives a group to foods that have none; it never changes one already given. */
export function classifyFoods(deps: DietitianToolDeps, input: unknown) {
  const parsed = classifySchema.safeParse(input);
  if (!parsed.success) return logged(deps, "classify_foods", { ok: false, error: `Clasificación no válida. ${issuesOf(parsed.error)}` });
  try {
    const classified: { food: string; name: string; group: FoodGroup }[] = [];
    const skipped: string[] = [];
    for (const { food: ref, group, family } of parsed.data.foods) {
      const food = deps.foods.getByRef(ref);
      if (food === null) skipped.push(`${ref}: no lo conozco`);
      else if (food.foodGroup !== null) skipped.push(`${food.name}: ya está en «${GROUP_LABELS[food.foodGroup]}»`);
      else {
        const actual = looksLikeProteinPowder(food) ? "protein_powder" : group;
        deps.foods.classify(ref, actual, family ?? null);
        classified.push({ food: ref, name: food.name, group: actual });
      }
    }
    return logged(deps, "classify_foods", { ok: true as const, classified, skipped });
  } catch (error) {
    return failed(deps, "classify_foods", error, "No se pudieron clasificar los alimentos.");
  }
}

const planView = (plan: StoredPlan | null) =>
  plan === null ? null : { id: plan.id, version: plan.version, reason: plan.reason, createdAt: plan.createdAt, content: plan.content };

export function getActivePlan(deps: DietitianToolDeps) {
  try {
    const draft = deps.plans.getLatestDraft("diet");
    const active = deps.plans.getActive("diet");
    const pending = draft !== null && (active === null || draft.version > active.version) ? draft : null;
    return logged(deps, "get_active_plan", { ok: true as const, active: planView(active), draft: planView(pending) });
  } catch (error) {
    return failed(deps, "get_active_plan", error, "No se pudo leer el plan.");
  }
}

function pickPlan(deps: DietitianToolDeps, planId: unknown): StoredPlan | null {
  if (typeof planId === "number") {
    const plan = deps.plans.get(planId);
    return plan?.type === "diet" ? plan : null;
  }
  return deps.plans.getLatestDraft("diet") ?? deps.plans.getActive("diet");
}

export async function buildShoppingListTool(deps: DietitianToolDeps, input: { planId?: unknown }) {
  try {
    const stored = pickPlan(deps, input.planId);
    if (stored === null) return logged(deps, "build_shopping_list", { ok: false, error: "No hay ningún plan de dieta." });
    const { plan } = stored.content as StoredDietPlan;
    const { sections, cost, webPrices } = await shoppingAndCost(deps, plan, foodsOf(deps, plan));
    return logged(deps, "build_shopping_list", { ok: true as const, planId: stored.id, sections, cost, webPrices, approximate: true as const });
  } catch (error) {
    return failed(deps, "build_shopping_list", error, "No se pudo preparar la lista de la compra.");
  }
}

export async function findAlternativesTool(deps: DietitianToolDeps, input: { food: unknown; grams: unknown }) {
  try {
    const parsed = z.object({ food: z.string(), grams: z.number().positive().max(5000) }).safeParse(input);
    if (!parsed.success) return logged(deps, "find_alternatives", { ok: false, error: issuesOf(parsed.error) });
    if (deps.criteria === null) return logged(deps, "find_alternatives", { ok: false, error: MISSING_CRITERIA });
    const original = deps.foods.getByRef(parsed.data.food);
    if (original === null) return logged(deps, "find_alternatives", { ok: false, error: `No conozco ${parsed.data.food}.` });
    if (original.exchangeGroup === null) {
      return logged(deps, "find_alternatives", {
        ok: false,
        error: "Este alimento no tiene grupo de intercambio en la lista del autor: no puedo proponer alternativas.",
      });
    }
    const alternatives = findAlternatives({
      original,
      grams: parsed.data.grams,
      candidates: deps.foods.ownInGroup(original.exchangeGroup),
      exclusions: deps.profiles.get()?.foodExclusions ?? [],
      macroTolerancePct: deps.criteria.nutrition.macroTolerancePct,
    });
    const withPrices = [];
    for (const alternative of alternatives) {
      const food = deps.foods.getByRef(alternative.ref);
      const price = food === null ? null : await deps.prices.priceOf(food);
      withPrices.push({
        ...alternative,
        pricePerKg: price?.pricePerKg ?? null,
        ...(price?.sourceUrl === undefined ? {} : { priceSourceUrl: price.sourceUrl }),
      });
    }
    return logged(deps, "find_alternatives", { ok: true as const, alternatives: withPrices });
  } catch (error) {
    return failed(deps, "find_alternatives", error, "No se pudieron buscar alternativas.");
  }
}

const webNutritionSchema = z
  .object({
    sourceUrl: z.string(),
    grams: z.number().positive().max(5000),
    kcal: z.number().min(0),
    proteinG: z.number().min(0),
    carbsG: z.number().min(0),
    fatG: z.number().min(0),
  })
  .strict();

const addFoodSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    per100g: per100gSchema.optional(),
    /** The figures as a page of search_web gives them: checked against its text and converted by code. */
    web: webNutritionSchema.optional(),
    pricePerKg: z.number().positive().max(1000).optional(),
    /** Grams of one piece, when the user gives it (an egg, a piece of fruit). */
    unitWeightG: z.number().positive().max(2000).optional(),
    origin: z.enum(["user", "estimated"]),
  })
  .strict()
  .refine((food) => (food.per100g === undefined) !== (food.web === undefined), "Indica per100g o web, uno de los dos")
  .refine((food) => food.web === undefined || food.origin === "estimated", "Un dato de la web es siempre origin estimated")
  .refine(
    (food) => food.pricePerKg === undefined || food.origin === "user",
    "pricePerKg solo si el precio lo da el usuario; uno de la web se guarda con save_price",
  );

/** The page of search_web a figure comes from: it must be a result of this request and contain every figure. */
function webEvidence(deps: DietitianToolDeps, url: string, missingIn: (text: string) => string[]): { error: string } | null {
  const page = deps.web?.find(url) ?? null;
  if (page === null) return { error: "Esa URL no está entre los resultados de search_web de este encargo: usa la URL exacta de un resultado." };
  const missing = missingIn(`${page.title} … ${page.snippet}`);
  if (missing.length === 0) return null;
  return {
    error:
      `El extracto de esa página no contiene: ${missing.join(", ")}. Copia las cifras tal como aparecen; si el extracto no ` +
      "las trae, dilo y pide el dato al usuario.",
  };
}

/** Refuses to save as the user's, after a search, figures that the user has not given. */
function notFromUser(deps: DietitianToolDeps, figures: Record<string, number>): { error: string } | null {
  const missing = deps.web?.notFromUser(figures) ?? [];
  if (missing.length === 0) return null;
  return {
    error:
      `La petición no trae: ${missing.join(", ")}. Solo es un dato del usuario si lo ha dado él; si lo has leído en ` +
      "internet, guárdalo con su URL o pide el dato al usuario.",
  };
}

/** The food whose price counts: a cooked food is bought as its raw food. */
function boughtFood(deps: DietitianToolDeps, food: Food): Food {
  return (food.rawFood === null ? undefined : deps.foods.findOwn(food.rawFood.name, 1)[0]) ?? food;
}

export function addFood(deps: DietitianToolDeps, input: unknown) {
  const parsed = addFoodSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "add_food", { ok: false, error: `Alimento no válido. ${issuesOf(parsed.error)}` });
  try {
    const { web, per100g: given, ...data } = parsed.data;
    // A model estimate fills a gap; it never replaces values the author or the user gave.
    const key = foodKey(data.name);
    const existing = deps.foods.findOwn(data.name).find((food) => foodKey(food.name) === key);
    if (data.origin === "estimated" && existing !== undefined && existing.origin !== "estimated") {
      return logged(deps, "add_food", {
        ok: false,
        error: `Ya existe «${existing.name}» con valores del autor o del usuario (${existing.ref}); usa esos.`,
      });
    }
    if (data.origin === "estimated" && web === undefined && existing != null && existing.sourceUrl !== null) {
      return logged(deps, "add_food", {
        ok: false,
        error: `Ya existe «${existing.name}» con valores de ${existing.sourceUrl} (${existing.ref}); usa esos.`,
      });
    }
    const evidence =
      web !== undefined
        ? webEvidence(deps, web.sourceUrl, (text) => missingNutrition(text, web))
        : data.origin === "user" && given !== undefined
          ? notFromUser(deps, {
              kcal: given.kcal,
              proteínas: given.proteinG,
              hidratos: given.carbsG,
              grasas: given.fatG,
              ...(data.pricePerKg === undefined ? {} : { precio: data.pricePerKg }),
            })
          : null;
    if (evidence !== null) return logged(deps, "add_food", { ok: false, ...evidence });
    const per100g = per100gSchema.safeParse(web === undefined ? given : toPer100g(web));
    if (!per100g.success) return logged(deps, "add_food", { ok: false, error: `Valores por 100 g imposibles. ${issuesOf(per100g.error)}` });
    const food = deps.foods.saveOwn(
      { ...data, per100g: per100g.data, ...(web === undefined ? {} : { sourceUrl: web.sourceUrl }) },
      deps.now(),
    );
    if (web !== undefined) deps.web?.markSaved(web.sourceUrl);
    // The user's last price wins, whichever tool saved it.
    if (data.pricePerKg !== undefined) deps.foodPrices.saveUser(boughtFood(deps, food).ref, data.pricePerKg, deps.now());
    return logged(deps, "add_food", { ok: true as const, food }, { origin: data.origin, web: web !== undefined });
  } catch (error) {
    return failed(deps, "add_food", error, "No se pudo guardar el alimento.");
  }
}

const savePriceSchema = z
  .object({
    food: z.string(),
    priceEur: z.number().positive().max(1000),
    amount: z.number().positive().max(50_000),
    unit: z.enum(["g", "kg"]),
    sourceUrl: z.string().optional(),
  })
  .strict();

/** Saves what a food costs: the user's price or, with the page it was read on, an estimate from the web. */
export function savePrice(deps: DietitianToolDeps, input: unknown) {
  const parsed = savePriceSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "save_price", { ok: false, error: `Precio no válido. ${issuesOf(parsed.error)}` });
  try {
    const { food: ref, sourceUrl, ...price } = parsed.data;
    const named = deps.foods.getByRef(ref);
    if (named === null) return logged(deps, "save_price", { ok: false, error: `No conozco ${ref}: búscalo antes con lookup_food.` });
    const food = boughtFood(deps, named);
    const pricePerKg = toPricePerKg(price);
    if (pricePerKg <= 0 || pricePerKg > 1000) {
      return logged(deps, "save_price", { ok: false, error: `${pricePerKg} € por kilo no es un precio posible: revisa la cantidad.` });
    }
    if (sourceUrl === undefined) {
      const unbacked = notFromUser(deps, { precio: price.priceEur });
      if (unbacked !== null) return logged(deps, "save_price", { ok: false, ...unbacked });
      deps.foodPrices.saveUser(food.ref, pricePerKg, deps.now());
    } else {
      const evidence = webEvidence(deps, sourceUrl, (text) => missingPrice(text, price));
      if (evidence !== null) return logged(deps, "save_price", { ok: false, ...evidence });
      if (!deps.foodPrices.saveWeb(food.ref, pricePerKg, sourceUrl, deps.now())) {
        return logged(deps, "save_price", { ok: false, error: `«${food.name}» ya tiene un precio dado por el usuario: usa ese.` });
      }
      deps.web?.markSaved(sourceUrl);
    }
    const origin = sourceUrl === undefined ? ("user" as const) : ("web" as const);
    return logged(
      deps,
      "save_price",
      { ok: true as const, food: food.ref, name: food.name, pricePerKg, origin, sourceUrl: sourceUrl ?? null },
      { origin },
    );
  } catch (error) {
    return failed(deps, "save_price", error, "No se pudo guardar el precio.");
  }
}

export async function lookupFood(deps: DietitianToolDeps, input: { name?: unknown; englishQuery?: unknown; barcode?: unknown }) {
  const parsed = z
    .object({
      name: z.string().trim().min(1).max(80),
      englishQuery: z.string().trim().min(1).max(120).optional(),
      barcode: z.string().regex(/^\d{8,14}$/).optional(),
    })
    .safeParse(input);
  if (!parsed.success) return logged(deps, "lookup_food", { ok: false, error: issuesOf(parsed.error) });
  try {
    const result = await deps.lookup.lookup(parsed.data);
    return logged(deps, "lookup_food", result, "from" in result ? { from: result.from } : {});
  } catch (error) {
    return failed(deps, "lookup_food", error, "No se pudo buscar el alimento.");
  }
}

export function getProfileForDiet(deps: DietitianToolDeps) {
  return logged(deps, "get_profile", { ok: true as const, profile: deps.profiles.get() });
}

/** The dietitian's tools. `onDraftSaved` lets the agent report the draft it created, from code. */
export function createDietitianTools(deps: DietitianToolDeps, onDraftSaved: (planId: number) => void) {
  const settingsInput = z.object({
    energyPct: z.number().optional().describe("Déficit o superávit calórico, en %; nada en mantenimiento"),
    proteinGPerKg: z.number().optional().describe("Proteína, en g por kg de peso"),
    fatPctOfCalories: z.number().optional().describe("Grasa, en % de las calorías"),
  });
  const looseItem = z.object({ food: z.string().describe("Referencia de lookup_food, como own:12"), grams: z.number() });
  return {
    get_profile: tool({
      description: "Lee el perfil del usuario: datos físicos, preferencias, exclusiones y presupuesto semanal.",
      inputSchema: z.object({}),
      execute: async () => getProfileForDiet(deps),
    }),
    calculate_requirements: tool({
      description:
        "Calcula TMB, gasto diario, objetivo calórico y macros de la fase activa con el perfil y los criterios profesionales. " +
        "Sin valores, usa los de por defecto; con ellos, los del usuario, siempre dentro de los rangos saludables que " +
        "devuelve (un valor fuera de rango se rechaza). Usa siempre estas cifras: no calcules nada tú.",
      inputSchema: z.object({ settings: settingsInput.optional() }),
      execute: async (input) => calculateRequirementsTool(deps, input),
    }),
    list_foods: tool({
      description:
        "Catálogo completo de alimentos por grupo, con su referencia, kcal y macros por 100 g, tipo de hidratos y precio por " +
        "kilo. Léelo entero antes de componer una dieta: ya trae las referencias, sin pasar por lookup_food.",
      inputSchema: z.object({}),
      execute: async () => listFoods(deps),
    }),
    classify_foods: tool({
      description:
        "Dice qué es cada alimento que aún no tiene grupo (los de USDA, los de código de barras o los que dicta el usuario). " +
        "Hace falta para usarlos en una dieta.",
      inputSchema: z.object({
        foods: z.array(
          z.object({
            food: z.string().describe("Referencia, como usda:171477"),
            group: z.string().describe("Identificador en inglés. " + FOOD_GROUPS.map((group) => `${group}: ${GROUP_LABELS[group]}`).join("; ")),
            family: z.string().optional().describe("Tipo de alimento en una palabra: pasta, arroz, pan, patata…"),
          }),
        ),
      }),
      execute: async (input) => classifyFoods(deps, input),
    }),
    lookup_food: tool({
      description:
        "Busca un alimento y sus valores por 100 g: primero los del autor, luego la caché y luego USDA (texto en inglés, " +
        "indicando raw o cooked) u Open Food Facts (código de barras). Devuelve candidatos con su referencia.",
      inputSchema: z.object({
        name: z.string().describe("Nombre en español, como lo dice el usuario"),
        englishQuery: z.string().optional().describe("Búsqueda en inglés para USDA, p. ej. 'rice white cooked'"),
        barcode: z.string().optional().describe("Código de barras de un producto envasado"),
      }),
      execute: async (input) => lookupFood(deps, input),
    }),
    add_food: tool({
      description:
        "Guarda un alimento propio con sus valores por 100 g. origin 'user' si el dato lo da el usuario; 'estimated' " +
        "solo como último recurso, cuando no hay otra fuente, y díselo al usuario. Si el dato sale de search_web, pasa web " +
        "en lugar de per100g, con las cifras tal como aparecen en el extracto: el código las comprueba y las convierte a 100 g.",
      inputSchema: z.object({
        name: z.string(),
        aliases: z.array(z.string()).optional(),
        per100g: z.object({ kcal: z.number(), proteinG: z.number(), carbsG: z.number(), fatG: z.number() }).optional(),
        web: z
          .object({
            sourceUrl: z.string().describe("URL exacta del resultado de search_web"),
            grams: z.number().describe("Gramos a los que se refieren las cifras: 100, o los de la ración"),
            kcal: z.number(),
            proteinG: z.number(),
            carbsG: z.number(),
            fatG: z.number(),
          })
          .optional()
          .describe("Solo para un dato de search_web, con origin estimated"),
        pricePerKg: z.number().optional().describe("Solo si el precio lo da el usuario"),
        unitWeightG: z.number().optional().describe("Gramos de una pieza, solo si el usuario lo dice (un huevo, una pieza de fruta)"),
        origin: z.string().describe("user o estimated"),
      }),
      execute: async (input) => addFood(deps, input),
    }),
    save_price: tool({
      description:
        "Guarda lo que cuesta un alimento; el código calcula el precio por kilo. Sin sourceUrl, es un precio que da el " +
        "usuario y manda sobre cualquier otro. Con sourceUrl, es un precio de search_web: se guarda como estimado, solo " +
        "si el extracto contiene el precio en euros y la cantidad.",
      inputSchema: z.object({
        food: z.string().describe("Referencia de lookup_food, como own:12"),
        priceEur: z.number().describe("Precio en euros de esa cantidad"),
        amount: z.number().describe("Cantidad que se compra por ese precio; 1 con unit kg si es un precio por kilo"),
        unit: z.string().describe("g o kg"),
        sourceUrl: z.string().optional().describe("URL exacta del resultado de search_web, si el precio sale de ahí"),
      }),
      execute: async (input) => savePrice(deps, input),
    }),
    save_plan: tool({
      description:
        "Valida y guarda la dieta semanal como borrador: 7 días (mon…sun), sus comidas y los alimentos con su referencia " +
        "y gramos. El código ajusta los gramos para llegar al objetivo y comprueba los totales, las frecuencias semanales de " +
        "cada grupo de alimentos y el presupuesto; si algo no cumple, lo devuelve todo junto para que corrijas el menú.",
      inputSchema: z.object({
        plan: z.object({
          days: z.array(z.object({ day: z.string(), meals: z.array(z.object({
              name: z.string(),
              items: z.array(looseItem),
              preparation: z.string().optional().describe("Cómo se cocina, en una a tres frases (máximo 300 caracteres), sin gramos ni kcal"),
            })) })),
          notes: z.string().optional(),
        }),
        reason: z.string().describe("Motivo del plan o del cambio, en una frase"),
        settings: settingsInput.optional().describe("Los mismos valores que usaste en calculate_requirements"),
        settingsReason: z
          .string()
          .optional()
          .describe("Por qué esos valores para este usuario: objetivo, plazo, experiencia con dietas, adherencia"),
      }),
      execute: async (input) => savePlan(deps, input, onDraftSaved),
    }),
    get_active_plan: tool({
      description: "Devuelve la dieta activa y el borrador pendiente de confirmar, si lo hay.",
      inputSchema: z.object({}),
      execute: async () => getActivePlan(deps),
    }),
    estimate_plan_cost: tool({
      description: 
        "Coste semanal aproximado de un plan (por defecto, el borrador o el activo), los alimentos sin precio y los que " +
        "llevan un precio estimado de internet, con su URL (webPrices).",
      inputSchema: z.object({ planId: z.number().optional() }),
      execute: async (input) => {
        const result = await buildShoppingListTool(deps, input);
        return result.ok ? { ok: true, planId: result.planId, cost: result.cost, webPrices: result.webPrices, approximate: true } : result;
      },
    }),
    find_alternatives: tool({
      description:
        "Alternativas de un alimento dentro de su grupo de intercambio del autor, con los gramos ajustados por código, " +
        "su desviación de macros y su precio. Respeta las exclusiones del perfil. Propónlas; nunca sustituyas sin preguntar.",
      inputSchema: z.object({ food: z.string(), grams: z.number() }),
      execute: async (input) => findAlternativesTool(deps, input),
    }),
    build_shopping_list: tool({
      description: "Lista de la compra semanal de un plan (por defecto, el borrador o el activo), por secciones, con su coste.",
      inputSchema: z.object({ planId: z.number().optional() }),
      execute: async (input) => buildShoppingListTool(deps, input),
    }),
    ...mealTools(deps),
    ...webSearchTools(deps.web),
  };
}

import { tool } from "ai";
import { z } from "zod";
import type { Criteria, Range } from "../../../domain/criteria.ts";
import { localIsoDate } from "../../../domain/dates.ts";
import {
  buildShoppingList,
  dietPlanSchema,
  estimateCost,
  evaluatePlan,
  findAlternatives,
  type DietPlan,
  type Targets,
} from "../../../domain/diet.ts";
import { foodKey, per100gSchema, type Food } from "../../../domain/foods.ts";
import { calculateRequirements, type NutritionChoice, type NutritionSettings } from "../../../domain/nutrition.ts";
import { onboardingStatus } from "../../../domain/onboarding.ts";
import type { FoodLookup } from "../../../foods/lookup.ts";
import type { PriceResolver } from "../../../foods/prices.ts";
import type { Logger } from "../../../logger.ts";
import type { FoodsRepo } from "../../../storage/repos/foods-repo.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { PlansRepo, StoredPlan } from "../../../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { ToolResult } from "../../shared/types.ts";

export type DietitianToolDeps = {
  profiles: ProfileRepo;
  goalPhases: GoalPhasesRepo;
  goals: GoalsRepo;
  foods: FoodsRepo;
  plans: PlansRepo;
  lookup: FoodLookup;
  prices: PriceResolver;
  /** null while config/criteria.json is missing or invalid. */
  criteria: Criteria | null;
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
  "Faltan los criterios del autor (config/criteria.json): no puedo calcular requerimientos ni validar planes. " +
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
    criteria: deps.criteria.nutrition,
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

function foodsOf(deps: DietitianToolDeps, plan: DietPlan): Map<string, Food> {
  const foods = new Map<string, Food>();
  for (const item of plan.days.flatMap((d) => d.meals.flatMap((m) => m.items))) {
    const food = deps.foods.getByRef(item.food);
    if (food !== null) foods.set(item.food, food);
  }
  return foods;
}

async function shoppingAndCost(deps: DietitianToolDeps, plan: DietPlan, foods: Map<string, Food>) {
  const rawFoodOf = (name: string) => deps.foods.findOwn(name, 1)[0] ?? null;
  const sections = buildShoppingList(plan, foods, rawFoodOf);
  const prices = new Map<string, number | null>();
  for (const item of sections.flatMap((s) => s.items)) {
    const food = deps.foods.getByRef(item.ref);
    prices.set(item.ref, food === null ? null : ((await deps.prices.priceOf(food))?.pricePerKg ?? null));
  }
  return { sections, cost: estimateCost(sections, prices) };
}

export type SavePlanResult =
  | { ok: true; planId: number; version: number; cost: ReturnType<typeof estimateCost>; budgetEur: number | null; generic: boolean }
  | { ok: false; error: string; days?: ReturnType<typeof evaluatePlan>["days"]; cost?: ReturnType<typeof estimateCost> };

/**
 * Checks a diet plan with code (schema, daily totals against the targets, weekly cost against the
 * budget) and stores it as a new draft version. Rejections carry the deviation so the model can fix it.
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
    const plan = parsed.data;
    const foods = foodsOf(deps, plan);
    const evaluation = evaluatePlan(plan, foods, targets, deps.criteria!.nutrition);
    if (evaluation.unknownFoods.length > 0) {
      return log(
        { ok: false, error: `Alimentos desconocidos: ${evaluation.unknownFoods.join(", ")}. Búscalos con lookup_food.` },
        "unknown_foods",
      );
    }
    if (!evaluation.withinTolerance) {
      const { kcalTolerancePct, macroTolerancePct } = deps.criteria!.nutrition;
      return log(
        {
          ok: false,
          error:
            `Días fuera de tolerancia (±${kcalTolerancePct} % en kcal, ±${macroTolerancePct} % en cada macro). ` +
            "Ajusta los gramos de esos días y vuelve a guardar.",
          days: evaluation.days.filter((d) => !d.withinTolerance),
        },
        "tolerance",
      );
    }
    const { cost } = await shoppingAndCost(deps, plan, foods);
    const budgetEur = deps.profiles.get()?.weeklyFoodBudgetEur ?? null;
    if (budgetEur !== null && cost.totalEur > budgetEur) {
      return log(
        {
          ok: false,
          error:
            `Supera el presupuesto semanal: ${cost.totalEur} € frente a ${budgetEur} €. Sustituye alimentos por ` +
            "otros más baratos de su grupo (find_alternatives) y vuelve a guardar.",
          cost,
        },
        "budget",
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
    return log({ ok: true, planId: id, version, cost, budgetEur, generic });
  } catch (error) {
    return failed(deps, "save_plan", error, "No se pudo guardar el plan.");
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
    const { sections, cost } = await shoppingAndCost(deps, plan, foodsOf(deps, plan));
    return logged(deps, "build_shopping_list", { ok: true as const, planId: stored.id, sections, cost, approximate: true as const });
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
      withPrices.push({ ...alternative, pricePerKg: price?.pricePerKg ?? null });
    }
    return logged(deps, "find_alternatives", { ok: true as const, alternatives: withPrices });
  } catch (error) {
    return failed(deps, "find_alternatives", error, "No se pudieron buscar alternativas.");
  }
}

const addFoodSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    aliases: z.array(z.string().trim().min(1).max(80)).max(20).optional(),
    per100g: per100gSchema,
    pricePerKg: z.number().positive().max(1000).optional(),
    origin: z.enum(["user", "estimated"]),
  })
  .strict();

export function addFood(deps: DietitianToolDeps, input: unknown) {
  const parsed = addFoodSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "add_food", { ok: false, error: `Alimento no válido. ${issuesOf(parsed.error)}` });
  try {
    // A model estimate fills a gap; it never replaces values the author or the user gave.
    const key = foodKey(parsed.data.name);
    const existing = deps.foods.findOwn(parsed.data.name).find((food) => foodKey(food.name) === key);
    if (parsed.data.origin === "estimated" && existing !== undefined && existing.origin !== "estimated") {
      return logged(deps, "add_food", {
        ok: false,
        error: `Ya existe «${existing.name}» con valores del autor o del usuario (${existing.ref}); usa esos.`,
      });
    }
    const food = deps.foods.saveOwn(parsed.data, deps.now());
    return logged(deps, "add_food", { ok: true as const, food }, { origin: parsed.data.origin });
  } catch (error) {
    return failed(deps, "add_food", error, "No se pudo guardar el alimento.");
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
        "Calcula TMB, gasto diario, objetivo calórico y macros de la fase activa con el perfil y los criterios del autor. " +
        "Sin valores, usa los de por defecto; con ellos, los del usuario, siempre dentro de los rangos saludables que " +
        "devuelve (un valor fuera de rango se rechaza). Usa siempre estas cifras: no calcules nada tú.",
      inputSchema: z.object({ settings: settingsInput.optional() }),
      execute: async (input) => calculateRequirementsTool(deps, input),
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
        "solo como último recurso, cuando no hay otra fuente, y díselo al usuario.",
      inputSchema: z.object({
        name: z.string(),
        aliases: z.array(z.string()).optional(),
        per100g: z.object({ kcal: z.number(), proteinG: z.number(), carbsG: z.number(), fatG: z.number() }),
        pricePerKg: z.number().optional(),
        origin: z.string().describe("user o estimated"),
      }),
      execute: async (input) => addFood(deps, input),
    }),
    save_plan: tool({
      description:
        "Valida y guarda la dieta semanal como borrador: 7 días (mon…sun), sus comidas y los alimentos con su referencia " +
        "y gramos. El código suma los totales, los compara con el objetivo y el coste con el presupuesto; si algo no " +
        "cuadra, devuelve la desviación para que corrijas los gramos y vuelvas a guardar.",
      inputSchema: z.object({
        plan: z.object({
          days: z.array(z.object({ day: z.string(), meals: z.array(z.object({ name: z.string(), items: z.array(looseItem) })) })),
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
      description: "Coste semanal aproximado de un plan (por defecto, el borrador o el activo) y los alimentos sin precio.",
      inputSchema: z.object({ planId: z.number().optional() }),
      execute: async (input) => {
        const result = await buildShoppingListTool(deps, input);
        return result.ok ? { ok: true, planId: result.planId, cost: result.cost, approximate: true } : result;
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
  };
}

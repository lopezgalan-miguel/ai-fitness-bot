import { tool } from "ai";
import { z } from "zod";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { dayProgress, mealTotals, type MealItem } from "../../../domain/meals.ts";
import type { StoredMeal } from "../../../storage/repos/meals-repo.ts";
import type { ToolResult } from "../../shared/types.ts";
import type { DietitianToolDeps, StoredDietPlan } from "./index.ts";

const logMealSchema = z.object({
  mealId: z.number().int().positive().optional(),
  description: z.string().trim().min(1).max(200),
  eatenAt: z.iso.datetime({ offset: true }).optional(),
  items: z
    .array(z.object({ food: z.string().regex(/^(own|usda|off):\w+$/, "Usa la referencia que devuelve lookup_food, como own:12"), grams: z.number().positive().max(3000) }))
    .min(1)
    .max(20),
  origin: z.enum(["photo", "text"]),
  confidence: z.enum(["high", "medium", "low"]).optional(),
});

const getMealsSchema = z.object({ from: existingIsoDate.optional(), to: existingIsoDate.optional() });

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");
/** A meal can be logged a little ahead of the clock (the phone's time), never for later. */
const FUTURE_MARGIN_MS = 15 * 60_000;
const MAX_RANGE_DAYS = 31;

const targetsOf = (deps: DietitianToolDeps) => (deps.plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets ?? null;

const mealView = (meal: StoredMeal) => ({
  id: meal.id,
  description: meal.description,
  eatenAt: meal.eatenAt,
  status: meal.status,
  origin: meal.origin,
  confidence: meal.confidence,
  totals: meal.totals,
  items: meal.items.map((item) => ({
    name: item.name,
    grams: item.grams,
    estimated: item.estimated,
    ...(item.sourceUrl === undefined ? {} : { sourceUrl: item.sourceUrl }),
    ...mealTotals([item]),
  })),
});

function confirmedTotalsOn(deps: DietitianToolDeps, date: string) {
  return deps.meals.listConfirmed(date, date, deps.timezone).map((meal) => meal.totals);
}

function log<T extends object>(deps: DietitianToolDeps, name: string, result: ToolResult<T>, extra: object = {}): ToolResult<T> {
  deps.logger.info("tool_called", { tool: name, ok: result.ok, ...extra });
  return result;
}

/**
 * Counts a meal with the food data and keeps it pending: the manager confirms it with the user's
 * yes. With `mealId`, it corrects that pending meal. The numbers come from code, never the model.
 */
export function logMeal(deps: DietitianToolDeps, input: unknown) {
  const parsed = logMealSchema.safeParse(input);
  if (!parsed.success) return log(deps, "log_meal", { ok: false, error: issuesOf(parsed.error) });
  const { mealId, description, items, origin } = parsed.data;
  const now = deps.now();
  // A correction without a time keeps the one of the meal it corrects.
  const correcting = mealId === undefined ? null : deps.meals.get(mealId);
  const eatenAt =
    parsed.data.eatenAt !== undefined
      ? new Date(parsed.data.eatenAt)
      : correcting?.status === "pending"
        ? new Date(correcting.eatenAt)
        : now;
  if (eatenAt.getTime() > now.getTime() + FUTURE_MARGIN_MS) {
    return log(deps, "log_meal", { ok: false, error: "La comida no puede ser de más adelante que ahora." });
  }
  const resolved: MealItem[] = [];
  for (const { food: ref, grams } of items) {
    const food = deps.foods.getByRef(ref);
    if (food === null) return log(deps, "log_meal", { ok: false, error: `No conozco ${ref}: búscalo antes con lookup_food.` });
    resolved.push({
      food: food.ref,
      name: food.name,
      grams,
      per100g: food.per100g,
      estimated: food.origin === "estimated",
      ...(food.sourceUrl === null ? {} : { sourceUrl: food.sourceUrl }),
    });
  }
  // Told in words with its grams, a meal is as sure as the user; a photo always says how sure it is.
  const confidence = parsed.data.confidence ?? (origin === "text" ? "high" : "medium");
  const meal = { description, eatenAt, items: resolved, totals: mealTotals(resolved), origin, confidence } as const;
  let stored: StoredMeal | null;
  if (mealId === undefined) stored = deps.meals.savePending(meal, now);
  else {
    stored = deps.meals.replacePending(mealId, meal, now);
    if (stored === null) return log(deps, "log_meal", { ok: false, error: `La comida ${mealId} no está pendiente: no se puede corregir.` });
  }
  const day = localIsoDate(eatenAt, deps.timezone);
  const before = confirmedTotalsOn(deps, day);
  const targets = targetsOf(deps);
  return log(
    deps,
    "log_meal",
    {
      ok: true as const,
      meal: mealView(stored),
      day: dayProgress(before, targets),
      dayIfConfirmed: dayProgress([...before, stored.totals], targets),
      note: "Pendiente: enséñasela al usuario; solo cuenta cuando la confirme.",
    },
    { origin, corrected: mealId !== undefined },
  );
}

/** Confirmed meals by day, with each day's totals against the active diet, and the pending meal. */
export function getMeals(deps: DietitianToolDeps, input: unknown) {
  const parsed = getMealsSchema.safeParse(input);
  if (!parsed.success) return log(deps, "get_meals", { ok: false, error: issuesOf(parsed.error) });
  const today = localIsoDate(deps.now(), deps.timezone);
  const to = parsed.data.to ?? parsed.data.from ?? today;
  const from = parsed.data.from ?? to;
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000 + 1;
  if (days < 1 || days > MAX_RANGE_DAYS) return log(deps, "get_meals", { ok: false, error: `Pide entre 1 y ${MAX_RANGE_DAYS} días.` });
  const targets = targetsOf(deps);
  const byDay = new Map<string, StoredMeal[]>();
  for (const meal of deps.meals.listConfirmed(from, to, deps.timezone)) {
    const day = localIsoDate(new Date(meal.eatenAt), deps.timezone);
    byDay.set(day, [...(byDay.get(day) ?? []), meal]);
  }
  const pending = deps.meals.latestPending();
  return log(deps, "get_meals", {
    ok: true as const,
    days: [...byDay].map(([date, meals]) => {
      const progress = dayProgress(meals.map((m) => m.totals), targets);
      return { date, meals: meals.map(mealView), totals: progress.eaten, target: progress.target, remaining: progress.remaining };
    }),
    pending: pending === null ? null : mealView(pending),
  });
}

export function mealTools(deps: DietitianToolDeps) {
  return {
    log_meal: tool({
      description:
        "Cuenta una comida con los datos de los alimentos (referencias de lookup_food y gramos) y la deja pendiente: " +
        "el código suma kcal y macros, y devuelve el día antes y después de ella. Solo cuenta cuando el usuario la " +
        "confirma. Para corregir la comida pendiente (por ejemplo «eran 150 g de arroz»), pasa su mealId con la lista " +
        "completa ya corregida.",
      inputSchema: z.object({
        mealId: z.number().optional().describe("Id de la comida pendiente que se corrige"),
        description: z.string().describe("Descripción breve de la comida, p. ej. «Arroz con pollo y ensalada»"),
        eatenAt: z.string().optional().describe("Cuándo se comió, ISO 8601 con zona; por defecto, ahora"),
        items: z.array(z.object({ food: z.string().describe("Referencia de lookup_food, como own:12"), grams: z.number() })),
        origin: z.string().describe("photo si sale de una foto; text si el usuario la describe"),
        confidence: z.string().optional().describe("high, medium o low: lo segura que es la estimación"),
      }),
      execute: async (input) => logMeal(deps, input),
    }),
    get_meals: tool({
      description:
        "Comidas confirmadas por día, con los totales de cada día frente a la dieta activa, y la comida pendiente si la " +
        "hay. Sin fechas, hoy; con from y to (AAAA-MM-DD), ese rango, hasta 31 días.",
      inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }),
      execute: async (input) => getMeals(deps, input),
    }),
  };
}

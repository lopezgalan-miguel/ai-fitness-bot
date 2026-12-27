import { tool } from "ai";
import { z } from "zod";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { dayProgress, MEAL_TYPES, mealLabel, mealTotals, USUAL_TIME, type MealItem, type MealType } from "../../../domain/meals.ts";
import { instantOf, localTime, localTimeSchema } from "../../../domain/schedule.ts";
import type { StoredMeal } from "../../../storage/repos/meals-repo.ts";
import type { ToolResult } from "../../shared/types.ts";
import type { DietitianToolDeps, StoredDietPlan } from "./index.ts";

const logMealSchema = z.object({
  mealId: z.number().int().positive().optional(),
  mealType: z.enum(MEAL_TYPES),
  date: existingIsoDate.optional(),
  time: localTimeSchema.optional(),
  changeSlot: z.boolean().optional(),
  description: z.string().trim().min(1).max(200).optional(),
  items: z
    .array(z.object({ food: z.string().regex(/^(own|usda|off):\w+$/, "Usa la referencia que devuelve lookup_food, como own:12"), grams: z.number().positive().max(3000) }))
    .min(1)
    .max(20)
    .optional(),
  origin: z.enum(["photo", "text"]).optional(),
  confidence: z.enum(["high", "medium", "low"]).optional(),
});

const getMealsSchema = z.object({ from: existingIsoDate.optional(), to: existingIsoDate.optional() });

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");
/** A meal can be logged a little ahead of the clock (the phone's time), never for later. */
const FUTURE_MARGIN_MS = 15 * 60_000;
const MAX_RANGE_DAYS = 31;

const targetsOf = (deps: DietitianToolDeps) => (deps.plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets ?? null;

const dateOf = (deps: DietitianToolDeps, meal: StoredMeal) => localIsoDate(new Date(meal.eatenAt), deps.timezone);

const mealView = (deps: DietitianToolDeps, meal: StoredMeal) => ({
  id: meal.id,
  label: mealLabel(meal.type, dateOf(deps, meal), localIsoDate(deps.now(), deps.timezone)),
  type: meal.type,
  date: dateOf(deps, meal),
  replacesId: meal.replacesId,
  description: meal.description,
  eatenAt: meal.eatenAt,
  status: meal.status,
  origin: meal.origin,
  confidence: meal.confidence,
  totals: meal.totals,
  items: meal.items.map((item) => ({
    food: item.food,
    name: item.name,
    grams: item.grams,
    estimated: item.estimated,
    ...(item.sourceUrl === undefined ? {} : { sourceUrl: item.sourceUrl }),
    ...mealTotals([item]),
  })),
});

/** The totals of a day's confirmed meals, without the one a correction takes the place of. */
function confirmedTotalsOn(deps: DietitianToolDeps, date: string, exceptId: number | null = null) {
  return deps.meals.listConfirmed(date, date, deps.timezone).filter((meal) => meal.id !== exceptId).map((meal) => meal.totals);
}

function log<T extends object>(deps: DietitianToolDeps, name: string, result: ToolResult<T>, extra: object = {}): ToolResult<T> {
  deps.logger.info("tool_called", { tool: name, ok: result.ok, ...extra });
  return result;
}

type Slot = { type: MealType; date?: string | undefined; time?: string | undefined };

/** When a new meal was eaten: today, now, unless the user says otherwise. */
function newMealTime(deps: DietitianToolDeps, { type, date, time }: Slot, now: Date): Date {
  const today = localIsoDate(now, deps.timezone);
  const day = date ?? today;
  if (time !== undefined) return instantOf(day, time, deps.timezone);
  return day === today ? now : instantOf(day, USUAL_TIME[type], deps.timezone);
}

/**
 * When a corrected meal was eaten, or why the call is not a correction of it: another meal of the day or
 * another day is a new meal, unless the user asked for that change. Without a date, only today's meals
 * are corrected: that is what keeps today's lunch from taking the place of yesterday's.
 */
function correctedTime(deps: DietitianToolDeps, target: StoredMeal, { type, date, time }: Slot, changeSlot: boolean, now: Date): Date | string {
  const today = localIsoDate(now, deps.timezone);
  const current = dateOf(deps, target);
  const day = date ?? (changeSlot ? current : today);
  if (!changeSlot && (day !== current || (target.type !== null && type !== target.type))) {
    return (
      `La comida ${target.id} es «${mealLabel(target.type, current, today)}» y lo que mandas es «${mealLabel(type, day, today)}». Si es otra ` +
      `comida, llama a log_meal sin mealId. Si corriges la ${target.id}, manda su mealType y su date (${current}). Si el usuario ha ` +
      "pedido cambiarla de día o de tipo, repite con changeSlot: true."
    );
  }
  if (day === current && time === undefined) return new Date(target.eatenAt);
  const at = instantOf(day, time ?? localTime(new Date(target.eatenAt), deps.timezone), deps.timezone);
  // Moved to today without a time, its old one may not have come yet.
  return time === undefined && day === today && at > now ? now : at;
}

/**
 * Counts a meal with the food data and keeps it pending: the manager confirms it with the user's yes.
 * With `mealId`, it corrects that meal; a confirmed one keeps counting until its correction is
 * confirmed. The numbers and the dates come from code, never the model.
 */
export function logMeal(deps: DietitianToolDeps, input: unknown) {
  const reject = (error: string) => log(deps, "log_meal", { ok: false, error });
  const parsed = logMealSchema.safeParse(input);
  if (!parsed.success) return reject(issuesOf(parsed.error));
  const { mealId, mealType: type, date, time } = parsed.data;
  const now = deps.now();
  // A confirmed meal already being corrected: its pending correction is the one that changes.
  const target = mealId === undefined ? null : (deps.meals.pendingCorrectionOf(mealId) ?? deps.meals.get(mealId));
  if (mealId !== undefined && target === null) return reject(`No hay ninguna comida con el id ${mealId}.`);

  const description = parsed.data.description ?? target?.description;
  const origin = parsed.data.origin ?? target?.origin;
  if (description === undefined || origin === undefined || (parsed.data.items === undefined && target === null)) {
    return reject("Una comida nueva necesita description, items y origin.");
  }
  const eatenAt =
    target === null ? newMealTime(deps, { type, date, time }, now) : correctedTime(deps, target, { type, date, time }, parsed.data.changeSlot === true, now);
  if (typeof eatenAt === "string") return reject(eatenAt);
  if (eatenAt.getTime() > now.getTime() + FUTURE_MARGIN_MS) return reject("La comida no puede ser de más adelante que ahora.");
  const resolved: MealItem[] = parsed.data.items === undefined ? [...(target?.items ?? [])] : [];
  for (const { food: ref, grams } of parsed.data.items ?? []) {
    const food = deps.foods.getByRef(ref);
    if (food === null) return reject(`No conozco ${ref}: búscalo antes con lookup_food.`);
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
  const kept = parsed.data.items === undefined ? target?.confidence : undefined;
  const confidence = parsed.data.confidence ?? kept ?? (origin === "text" ? "high" : "medium");
  const meal = { type, description, eatenAt, items: resolved, totals: mealTotals(resolved), origin, confidence } as const;
  const stored =
    target?.status === "pending"
      ? (deps.meals.replacePending(target.id, meal, now) as StoredMeal)
      : deps.meals.savePending({ ...meal, replacesId: target?.id ?? null }, now);
  const day = localIsoDate(eatenAt, deps.timezone);
  const before = confirmedTotalsOn(deps, day);
  const without = confirmedTotalsOn(deps, day, stored.replacesId);
  const targets = targetsOf(deps);
  return log(
    deps,
    "log_meal",
    {
      ok: true as const,
      meal: mealView(deps, stored),
      day: dayProgress(before, targets),
      dayIfConfirmed: dayProgress([...without, stored.totals], targets),
      note: "Pendiente: enséñasela al usuario con su label (qué comida es y de qué día); solo cuenta cuando la confirme.",
    },
    { origin, corrected: mealId !== undefined },
  );
}

/** Confirmed meals by day, with each day's totals against the active diet, and the pending meals. */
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
  return log(deps, "get_meals", {
    ok: true as const,
    days: [...byDay].map(([date, meals]) => {
      const progress = dayProgress(meals.map((m) => m.totals), targets);
      return { date, meals: meals.map((m) => mealView(deps, m)), totals: progress.eaten, target: progress.target, remaining: progress.remaining };
    }),
    pending: deps.meals.listPending().map((m) => mealView(deps, m)),
  });
}

export function mealTools(deps: DietitianToolDeps) {
  return {
    log_meal: tool({
      description:
        "Cuenta una comida con los datos de los alimentos (referencias de lookup_food y gramos) y la deja pendiente: " +
        "el código suma kcal y macros, y devuelve el día antes y después de ella. Solo cuenta cuando el usuario la " +
        "confirma. No hay máximo de comidas al día: la que no encaje en ninguna es extra. Una comida nueva va siempre sin " +
        "mealId, aunque haya otra pendiente. Con mealId corrige esa comida, pendiente o registrada (por ejemplo «eran 150 g de " +
        "arroz»): items es la lista completa ya corregida; sin items, conserva los que tenía.",
      inputSchema: z.object({
        mealId: z.number().optional().describe("Solo para corregir: id de la comida que se corrige"),
        mealType: z
          .string()
          .describe("breakfast (desayuno), mid_morning (almuerzo de media mañana), lunch (comida del mediodía), snack (merienda), dinner (cena) o extra (cualquier otra)"),
        date: z.string().optional().describe("Día en que se comió, AAAA-MM-DD; por defecto, hoy. Al corregir una comida de otro día, el suyo"),
        time: z.string().optional().describe("Hora local HH:MM, solo si el usuario la dice"),
        changeSlot: z.boolean().optional().describe("true solo si el usuario ha pedido cambiar de día o de tipo la comida mealId"),
        description: z.string().optional().describe("Descripción breve, p. ej. «Arroz con pollo y ensalada». Obligatoria si es nueva"),
        items: z
          .array(z.object({ food: z.string().describe("Referencia de lookup_food, como own:12"), grams: z.number() }))
          .optional()
          .describe("Obligatorio si es nueva"),
        origin: z.string().optional().describe("photo si sale de una foto; text si el usuario la describe. Obligatorio si es nueva"),
        confidence: z.string().optional().describe("high, medium o low: lo segura que es la estimación"),
      }),
      execute: async (input) => logMeal(deps, input),
    }),
    get_meals: tool({
      description:
        "Comidas confirmadas por día, con los totales de cada día frente a la dieta activa, y las comidas pendientes. " +
        "Sin fechas, hoy; con from y to (AAAA-MM-DD), ese rango, hasta 31 días.",
      inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }),
      execute: async (input) => getMeals(deps, input),
    }),
  };
}

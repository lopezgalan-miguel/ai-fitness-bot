import { tool } from "ai";
import { z } from "zod";
import { localIsoDate } from "../../../domain/dates.ts";
import { dayProgress, mealLabel } from "../../../domain/meals.ts";
import type { Logger } from "../../../logger.ts";
import type { MealsRepo, StoredMeal } from "../../../storage/repos/meals-repo.ts";
import type { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { StoredDietPlan } from "../../dietitian/tools/index.ts";
import { named, type ProposalCheck } from "../../shared/proposals.ts";
import type { ToolResult } from "../../shared/types.ts";

export type MealToolDeps = {
  meals: MealsRepo;
  plans: PlansRepo;
  timezone: string;
  logger: Logger;
  /** When the current turn began: a meal logged before it is one the user has already seen. */
  turnStartedAt: Date;
  proposals?: ProposalCheck;
};

type MealSummary = { id: number; label: string; description: string; totals: unknown };
type Day = { date: string } & ReturnType<typeof dayProgress>;
type Confirmed = { meal: MealSummary; day: Day };
type Deletion = { meal: MealSummary; deleted: true; day: Day } | { meal: MealSummary; deleted: false; note: string };

/** How long the user's yes to a deletion can take; later, it is asked again. */
const DELETION_WAIT_MS = 24 * 3600_000;

const dateOf = (deps: MealToolDeps, meal: StoredMeal) => localIsoDate(new Date(meal.eatenAt), deps.timezone);

const summaryOf = (deps: MealToolDeps, meal: StoredMeal): MealSummary => ({
  id: meal.id,
  label: mealLabel(meal.type, dateOf(deps, meal), localIsoDate(deps.turnStartedAt, deps.timezone)),
  description: meal.description,
  totals: meal.totals,
});

/** What a day's confirmed meals add up to, against the active diet. */
function dayOf(deps: MealToolDeps, date: string): Day {
  const eaten = deps.meals.listConfirmed(date, date, deps.timezone).map((m) => m.totals);
  const targets = (deps.plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets ?? null;
  return { date, ...dayProgress(eaten, targets) };
}

/**
 * Confirms a pending meal, only if it was logged (or last corrected) in an earlier turn: the user saw
 * it and said yes. Returns the day's totals with it, against the active diet, computed by code.
 */
export function confirmMeal(deps: MealToolDeps, input: { mealId?: unknown; named?: unknown }): ToolResult<Confirmed> {
  const reject = (reason: string, error: string) => {
    deps.logger.info("tool_called", { tool: "confirm_meal", ok: false, reason });
    return { ok: false as const, error };
  };
  try {
    const meal = typeof input.mealId === "number" ? deps.meals.get(input.mealId) : null;
    if (meal === null || meal.status !== "pending") return reject("not_pending", "No hay ninguna comida pendiente con ese id.");
    if (Date.parse(meal.createdAt) >= deps.turnStartedAt.getTime()) {
      return reject(
        "same_turn",
        "La comida se acaba de registrar o corregir: enséñasela al usuario y espera a que la confirme en su siguiente mensaje.",
      );
    }
    const unseen = deps.proposals?.check({ kind: "meal", id: meal.id, changedAt: meal.createdAt }, input.named === true) ?? null;
    if (unseen !== null) return reject("not_seen", unseen);
    deps.meals.confirm(meal.id, deps.turnStartedAt);
    deps.logger.info("tool_called", { tool: "confirm_meal", ok: true, origin: meal.origin });
    return { ok: true, meal: summaryOf(deps, meal), day: dayOf(deps, dateOf(deps, meal)) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "confirm_meal", detail: (error as Error).message });
    return { ok: false, error: "No se pudo confirmar la comida." };
  }
}

/**
 * Deletes a meal. A pending one goes at once: it counted for nothing. A confirmed one, only if the user
 * was asked in an earlier turn; the first call notes the question.
 */
export function deleteMeal(deps: MealToolDeps, input: { mealId?: unknown; named?: unknown }): ToolResult<Deletion> {
  try {
    const meal = typeof input.mealId === "number" ? deps.meals.get(input.mealId) : null;
    if (meal === null) {
      deps.logger.info("tool_called", { tool: "delete_meal", ok: false, reason: "not_found" });
      return { ok: false, error: "No hay ninguna comida con ese id." };
    }
    const summary = summaryOf(deps, meal);
    const turn = deps.turnStartedAt.getTime();
    const askedAt = meal.deleteRequestedAt === null ? null : Date.parse(meal.deleteRequestedAt);
    const asked = askedAt !== null && askedAt < turn && turn - askedAt <= DELETION_WAIT_MS;
    // Asked, but the question had not reached them, or it was in another chat: it is asked again here.
    const unseen =
      meal.status !== "pending" && asked && meal.deleteRequestedAt !== null
        ? (deps.proposals?.check({ kind: "meal_deletion", id: meal.id, changedAt: meal.deleteRequestedAt }, input.named === true) ?? null)
        : null;
    if (unseen !== null) {
      deps.logger.info("tool_called", { tool: "delete_meal", ok: false, reason: "not_seen" });
      return { ok: false, error: unseen };
    }
    const deleted = meal.status === "pending" || asked;
    deps.logger.info("tool_called", { tool: "delete_meal", ok: true, deleted });
    if (!deleted) {
      deps.meals.requestDeletion(meal.id, deps.turnStartedAt);
      return {
        ok: true,
        meal: summary,
        deleted: false,
        note: "Todavía no se ha borrado: dile al usuario qué comida es y de qué día, y pregúntale si la borras. Si dice que sí, vuelve a llamar a delete_meal.",
      };
    }
    deps.meals.delete(meal.id);
    return { ok: true, meal: summary, deleted: true, day: dayOf(deps, dateOf(deps, meal)) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "delete_meal", detail: (error as Error).message });
    return { ok: false, error: "No se pudo borrar la comida." };
  }
}

export const mealTools = (deps: MealToolDeps) => ({
  confirm_meal: tool({
    description:
      "Registra la comida pendiente que el usuario vio en un mensaje anterior. Úsala solo si en su " +
      "último mensaje la ha confirmado de forma explícita. Si corrige una ya registrada, la sustituye. Devuelve el acumulado de su día frente a la dieta activa.",
    inputSchema: z.object({ mealId: z.number().describe("Id de la comida pendiente"), named }),
    execute: async (input) => confirmMeal(deps, input),
  }),
  delete_meal: tool({
    description:
      "Borra una comida que el usuario pide quitar. Una pendiente se descarta en el momento. Con una registrada, la primera " +
      "llamada no borra nada: pregunta al usuario y, si en su siguiente mensaje dice que sí, vuelve a llamarla.",
    inputSchema: z.object({ mealId: z.number().describe("Id de la comida"), named }),
    execute: async (input) => deleteMeal(deps, input),
  }),
});

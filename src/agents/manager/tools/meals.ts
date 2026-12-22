import { tool } from "ai";
import { z } from "zod";
import { localIsoDate } from "../../../domain/dates.ts";
import { dayProgress } from "../../../domain/meals.ts";
import type { Logger } from "../../../logger.ts";
import type { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import type { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { StoredDietPlan } from "../../dietitian/tools/index.ts";
import type { ToolResult } from "../../shared/types.ts";

export type MealToolDeps = {
  meals: MealsRepo;
  plans: PlansRepo;
  timezone: string;
  logger: Logger;
  /** When the current turn began: a meal logged before it is one the user has already seen. */
  turnStartedAt: Date;
};

type Confirmed = { meal: { id: number; description: string; totals: unknown }; day: { date: string } & ReturnType<typeof dayProgress> };

/**
 * Confirms a pending meal, only if it was logged (or last corrected) in an earlier turn: the user saw
 * it and said yes. Returns the day's totals with it, against the active diet, computed by code.
 */
export function confirmMeal(deps: MealToolDeps, input: { mealId?: unknown }): ToolResult<Confirmed> {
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
    deps.meals.confirm(meal.id, deps.turnStartedAt);
    const date = localIsoDate(new Date(meal.eatenAt), deps.timezone);
    const eaten = deps.meals.listConfirmed(date, date, deps.timezone).map((m) => m.totals);
    const targets = (deps.plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets ?? null;
    deps.logger.info("tool_called", { tool: "confirm_meal", ok: true, origin: meal.origin });
    return {
      ok: true,
      meal: { id: meal.id, description: meal.description, totals: meal.totals },
      day: { date, ...dayProgress(eaten, targets) },
    };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "confirm_meal", detail: (error as Error).message });
    return { ok: false, error: "No se pudo confirmar la comida." };
  }
}

export const mealTools = (deps: MealToolDeps) => ({
  confirm_meal: tool({
    description:
      "Registra como comida del día la comida pendiente que el usuario vio en un mensaje anterior. Úsala solo si en su " +
      "último mensaje la ha confirmado de forma explícita. Devuelve el acumulado del día frente a la dieta activa.",
    inputSchema: z.object({ mealId: z.number().describe("Id de la comida pendiente") }),
    execute: async (input) => confirmMeal(deps, input),
  }),
});

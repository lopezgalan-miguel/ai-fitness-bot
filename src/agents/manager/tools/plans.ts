import { tool } from "ai";
import { z } from "zod";
import type { Logger } from "../../../logger.ts";
import type { PlansRepo, StoredPlan } from "../../../storage/repos/plans-repo.ts";
import type { DietitianAnswer } from "../../dietitian/agent.ts";
import { isCreditExhausted } from "../../shared/errors.ts";
import type { ToolResult } from "../../shared/types.ts";

export type PlanToolDeps = {
  plans: PlansRepo;
  dietitian: { ask(request: string, options: { generic: boolean }): Promise<DietitianAnswer> };
  logger: Logger;
  /** When the current turn began: a draft made before it is one the user has already seen. */
  turnStartedAt: Date;
};

export async function askDietitian(
  deps: PlanToolDeps,
  input: { request?: unknown; generic?: unknown },
): Promise<ToolResult<DietitianAnswer>> {
  const request = typeof input.request === "string" ? input.request.trim() : "";
  if (request === "") {
    deps.logger.info("tool_called", { tool: "ask_dietitian", ok: false });
    return { ok: false, error: "Escribe la petición para el dietista con los datos que necesite." };
  }
  try {
    const answer = await deps.dietitian.ask(request, { generic: input.generic === true });
    deps.logger.info("tool_called", { tool: "ask_dietitian", ok: true, draft: answer.draftPlanId !== null });
    return { ok: true, ...answer };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "ask_dietitian", error: (error as Error).name, detail: (error as Error).message });
    return {
      ok: false,
      error: isCreditExhausted(error)
        ? "Se ha agotado el crédito del modelo de lenguaje: el dietista no puede responder hasta que se renueve."
        : "El dietista no ha podido responder ahora. Díselo al usuario y que lo intente en un momento.",
    };
  }
}

const planView = (plan: StoredPlan) => ({ id: plan.id, type: plan.type, version: plan.version, reason: plan.reason });

/** Activates the latest draft, only if it was made in an earlier turn: the user saw it and said yes. */
export function activatePlan(deps: PlanToolDeps, input: { planId?: unknown }): ToolResult<{ plan: ReturnType<typeof planView> }> {
  const reject = (reason: string, error: string) => {
    deps.logger.info("tool_called", { tool: "activate_plan", ok: false, reason });
    return { ok: false as const, error };
  };
  try {
    const plan = typeof input.planId === "number" ? deps.plans.get(input.planId) : null;
    if (plan === null || plan.status !== "draft") return reject("not_draft", "No hay ningún borrador con ese id.");
    if (deps.plans.getLatestDraft(plan.type)?.id !== plan.id) {
      return reject("not_latest", "Ese borrador ya no es el último: usa el más reciente.");
    }
    if (Date.parse(plan.createdAt) >= deps.turnStartedAt.getTime()) {
      return reject(
        "same_turn",
        "El borrador se acaba de crear: preséntaselo al usuario y espera a que lo confirme en su siguiente mensaje.",
      );
    }
    deps.plans.activate(plan.id, deps.turnStartedAt);
    deps.logger.info("tool_called", { tool: "activate_plan", ok: true, type: plan.type });
    return { ok: true, plan: planView(deps.plans.get(plan.id) as StoredPlan) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "activate_plan", detail: (error as Error).message });
    return { ok: false, error: "No se pudo activar el plan." };
  }
}

export const planTools = (deps: PlanToolDeps) => ({
  ask_dietitian: tool({
    description:
      "Delega en el dietista: requerimientos, dieta, alimentos, comidas, presupuesto, coste y lista de la compra. " +
      "No ve la conversación: escribe una petición completa con lo que el usuario ha pedido o cambiado. Devuelve su " +
      "respuesta y, si ha guardado un borrador de dieta, su id.",
    inputSchema: z.object({
      request: z.string().describe("Petición completa para el dietista"),
      generic: z
        .boolean()
        .optional()
        .describe("true solo si la entrevista está pendiente y el usuario ha aceptado una dieta genérica"),
    }),
    execute: async (input) => askDietitian(deps, input),
  }),
  activate_plan: tool({
    description:
      "Activa el último borrador de un plan y archiva el anterior. Úsala solo cuando el usuario haya confirmado de forma " +
      "explícita, en su último mensaje, un borrador que ya vio en un mensaje anterior.",
    inputSchema: z.object({ planId: z.number().describe("Id del borrador") }),
    execute: async (input) => activatePlan(deps, input),
  }),
});

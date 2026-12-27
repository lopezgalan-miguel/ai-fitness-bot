import { tool } from "ai";
import { z } from "zod";
import type { Logger } from "../../../logger.ts";
import type { PlansRepo, PlanType, StoredPlan } from "../../../storage/repos/plans-repo.ts";
import type { DietitianAnswer } from "../../dietitian/agent.ts";
import { named, type ProposalCheck } from "../../shared/proposals.ts";
import type { ToolResult } from "../../shared/types.ts";
import { routineConflicts, type Exercise, type RoutinePlan } from "../../../domain/training.ts";
import type { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import type { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import type { StoredRoutinePlan } from "../../trainer/tools/index.ts";
import { askSpecialist } from "./specialists.ts";

export type PlanToolDeps = {
  plans: PlansRepo;
  dietitian: { ask(request: string, options: { generic: boolean }): Promise<DietitianAnswer> };
  /** Active injuries and the exercise catalog: a routine that clashes with an injury is never activated. */
  injuries: InjuriesRepo;
  exercises: ExercisesRepo;
  logger: Logger;
  /** When the current turn began: a draft made before it is one the user has already seen. */
  turnStartedAt: Date;
  /** Whether the user had seen the draft when they said yes. */
  proposals?: ProposalCheck;
};

export function askDietitian(
  deps: PlanToolDeps,
  input: { request?: unknown; generic?: unknown },
): Promise<ToolResult<DietitianAnswer>> {
  return askSpecialist(deps, {
    tool: "ask_dietitian",
    name: "la dietista",
    request: input.request,
    ask: (request) => deps.dietitian.ask(request, { generic: input.generic === true }),
    logged: (answer) => ({ draft: answer.draftPlanId !== null }),
  });
}

/** The exercises of a routine that clash with the active injuries, by code, one line each. */
export function routineInjuryConflicts(
  deps: Pick<PlanToolDeps, "injuries" | "exercises">,
  plan: RoutinePlan,
): string[] {
  const injuries = deps.injuries.listActive().map((i) => ({ id: i.id, zone: i.zone, restrictions: i.restrictions }));
  if (injuries.length === 0) return [];
  const catalog = (name: string): Exercise | null => deps.exercises.byKey(name);
  return routineConflicts(plan, catalog, injuries).map(
    (c) => `${c.day}: ${c.exercise} choca con la lesión de ${c.zone} (id ${c.injuryId}): ${c.reasons.join("; ")}`,
  );
}

const planView = (plan: StoredPlan) => ({ id: plan.id, type: plan.type, version: plan.version, reason: plan.reason });

/** `planType`: the only type a specialist activates in its own chat; without it, both. */
export type ActivationDeps = Omit<PlanToolDeps, "dietitian"> & { planType?: PlanType };

/**
 * Activates the latest draft, only if it was made in an earlier turn: the user saw it and said yes.
 * A routine is checked again against the active injuries.
 */
export function activatePlan(
  deps: ActivationDeps,
  input: { planId?: unknown; named?: unknown },
): ToolResult<{ plan: ReturnType<typeof planView> }> {
  const reject = (reason: string, error: string) => {
    deps.logger.info("tool_called", { tool: "activate_plan", ok: false, reason });
    // A refusal because of an injury: the manager's reply will recommend seeing a professional.
    return { ok: false as const, error, ...(reason === "injuries" ? { injuryRelated: true } : {}) };
  };
  try {
    const plan = typeof input.planId === "number" ? deps.plans.get(input.planId) : null;
    if (plan === null || plan.status !== "draft") return reject("not_draft", "No hay ningún borrador con ese id.");
    if (deps.planType !== undefined && plan.type !== deps.planType) {
      return reject("other_type", "Ese plan no es de tu área: el usuario lo confirma en el chat de su especialista o en el principal.");
    }
    if (deps.plans.getLatestDraft(plan.type)?.id !== plan.id) {
      return reject("not_latest", "Ese borrador ya no es el último: usa el más reciente.");
    }
    if (Date.parse(plan.createdAt) >= deps.turnStartedAt.getTime()) {
      return reject(
        "same_turn",
        "El borrador se acaba de crear: preséntaselo al usuario y espera a que lo confirme en su siguiente mensaje.",
      );
    }
    const unseen = deps.proposals?.check({ kind: "plan", id: plan.id, changedAt: plan.createdAt }, input.named === true) ?? null;
    if (unseen !== null) return reject("not_seen", unseen);
    if (plan.type === "training") {
      // An injury recorded after the draft was saved: its restrictions apply all the same.
      const conflicts = routineInjuryConflicts(deps, (plan.content as StoredRoutinePlan).plan);
      if (conflicts.length > 0) {
        return reject(
          "injuries",
          "No se puede activar: la rutina choca con las restricciones de lesiones activas (se aplican aunque no estén " +
            `confirmadas). ${conflicts.join(". ")}. Explícaselo al usuario: el entrenador tiene que adaptarla antes.`,
        );
      }
    }
    deps.plans.activate(plan.id, deps.turnStartedAt);
    deps.logger.info("tool_called", { tool: "activate_plan", ok: true, type: plan.type });
    return { ok: true, plan: planView(deps.plans.get(plan.id) as StoredPlan) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "activate_plan", detail: (error as Error).message });
    return { ok: false, error: "No se pudo activar el plan." };
  }
}

export const activatePlanTool = (deps: ActivationDeps) =>
  tool({
    description:
      "Activa el último borrador de un plan y archiva el anterior. Úsala solo cuando el usuario haya confirmado de forma " +
      "explícita, en su último mensaje, un borrador que ya vio en un mensaje anterior.",
    inputSchema: z.object({ planId: z.number().describe("Id del borrador"), named }),
    execute: async (input) => activatePlan(deps, input),
  });

export const planTools = (deps: PlanToolDeps) => ({
  ask_dietitian: tool({
    description:
      "Delega en la dietista: requerimientos, dieta, alimentos, comidas, presupuesto, coste y lista de la compra. " +
      "No ve la conversación: escribe una petición completa con lo que el usuario ha pedido o cambiado. Devuelve su " +
      "respuesta y, si ha guardado un borrador de dieta, su id.",
    inputSchema: z.object({
      request: z.string().describe("Petición completa para la dietista"),
      generic: z
        .boolean()
        .optional()
        .describe("true solo si la entrevista está pendiente y el usuario ha aceptado una dieta genérica"),
    }),
    execute: async (input) => askDietitian(deps, input),
  }),
  activate_plan: activatePlanTool(deps),
});

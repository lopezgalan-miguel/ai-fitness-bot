import { tool } from "ai";
import { z } from "zod";
import type { RoutinePlan } from "../../../domain/training.ts";
import type { Logger } from "../../../logger.ts";
import type { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import type { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { PhysioAnswer, PhysioReview } from "../../physio/agent.ts";
import { isCreditExhausted } from "../../shared/errors.ts";
import { askTrainerWithReview, RoutineReviewError, type ReviewedTrainerAnswer } from "../../shared/routine-review.ts";
import type { ToolResult } from "../../shared/types.ts";
import type { TrainerAnswer } from "../../trainer/agent.ts";

export type SpecialistToolDeps = {
  trainer: { ask(request: string, options: { generic?: boolean }): Promise<TrainerAnswer> };
  /** `review` checks a routine draft against the active injuries, called by code after the trainer. */
  physio: { ask(request: string): Promise<PhysioAnswer>; review(plan: RoutinePlan): Promise<PhysioReview> };
  /** For the review of a routine draft: its drafts, and whether there are active injuries. */
  plans: PlansRepo;
  injuries: InjuriesRepo;
  now: () => Date;
  logger: Logger;
  turnStartedAt: Date;
};

/** A failure that is about an injury: the manager's reply gets the health notice. */
type InjuryFailure = { error: string; injuryRelated: true };

/**
 * Delegates one request to a specialist. Failures come back as data the manager can explain, with
 * an exhausted credit named as such.
 */
export async function askSpecialist<T extends object>(
  deps: { logger: Logger },
  spec: {
    tool: string;
    name: string;
    request: unknown;
    ask: (request: string) => Promise<T>;
    logged?: (answer: T) => object;
    /** A failure about an injury with its own explanation, instead of the generic one. */
    failure?: (error: unknown) => InjuryFailure | null;
  },
): Promise<ToolResult<T> | ({ ok: false } & InjuryFailure)> {
  const request = typeof spec.request === "string" ? spec.request.trim() : "";
  if (request === "") {
    deps.logger.info("tool_called", { tool: spec.tool, ok: false });
    return { ok: false, error: `Escribe la petición para el ${spec.name} con los datos que necesite.` };
  }
  try {
    const answer = await spec.ask(request);
    deps.logger.info("tool_called", { tool: spec.tool, ok: true, ...(spec.logged?.(answer) ?? {}) });
    return { ok: true, ...answer };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: spec.tool, error: (error as Error).name, detail: (error as Error).message });
    const own = spec.failure?.(error);
    if (own) return { ok: false, ...own };
    return {
      ok: false,
      error: isCreditExhausted(error)
        ? `Se ha agotado el crédito del modelo de lenguaje: ${spec.name} no puede responder hasta que se renueve.`
        : `Ahora mismo ${spec.name} no ha podido responder. Díselo al usuario y que lo intente en un momento.`,
    };
  }
}

/**
 * The review could not be completed: with active injuries a routine is never delivered unreviewed,
 * and the turn is about an injury, so the reply recommends a professional.
 */
function reviewFailure(error: unknown): InjuryFailure | null {
  if (!(error instanceof RoutineReviewError)) return null;
  const credit = isCreditExhausted(error.cause) ? " Se ha agotado el crédito del modelo de lenguaje hasta que se renueve." : "";
  return {
    error:
      "No se pudo completar la revisión del fisioterapeuta de la rutina, y con lesiones activas no se entrega una rutina " +
      `sin revisar: no hay ningún borrador pendiente.${credit} Díselo al usuario y que lo pida de nuevo en un momento.`,
    injuryRelated: true,
  };
}

/**
 * Delegates to the trainer and, if it saved a routine draft while there are active injuries, the code
 * has the physio review it (see askTrainerWithReview).
 */
export function askTrainer(
  deps: SpecialistToolDeps,
  input: { request?: unknown; generic?: unknown },
): Promise<ToolResult<ReviewedTrainerAnswer> | ({ ok: false } & InjuryFailure)> {
  return askSpecialist(deps, {
    tool: "ask_trainer",
    name: "el entrenador",
    request: input.request,
    ask: (request) => askTrainerWithReview(deps, request, { generic: input.generic === true }),
    logged: (answer) => ({
      draft: answer.draftPlanId !== null,
      ...(answer.review === null ? {} : { reviewRounds: answer.review.rounds, cautions: answer.review.cautions.length }),
    }),
    failure: reviewFailure,
  });
}

export type PhysioToolDeps = { physio: Pick<SpecialistToolDeps["physio"], "ask">; logger: Logger };

export function askPhysio(deps: PhysioToolDeps, input: { request?: unknown }): Promise<ToolResult<PhysioAnswer>> {
  return askSpecialist(deps, {
    tool: "ask_physio",
    name: "el fisioterapeuta",
    request: input.request,
    ask: (request) => deps.physio.ask(request),
    logged: (answer) => ({ injuries: answer.injuryIds.length }),
  });
}

export const physioTool = (deps: PhysioToolDeps) =>
  tool({
    description:
      "Delega en el fisioterapeuta: lesiones, dolores y molestias. Registra la lesión, propone sus restricciones " +
      "(pendientes de que el usuario las confirme), las cambia o la da por resuelta. No diagnostica. No ve la " +
      "conversación: escribe una petición completa con lo que el usuario ha contado (zona, desde cuándo, cómo empezó, " +
      "si tiene diagnóstico). Devuelve su respuesta y los ids de las lesiones registradas o cambiadas. Vuelve a " +
      "llamarlo solo si el usuario cuenta una señal de alarma, un dato que cambia la lesión o sus restricciones, o una " +
      "lesión nueva; no lo llames para trasladarle que confirma las restricciones o que niega las señales de alarma.",
    inputSchema: z.object({ request: z.string().describe("Petición completa para el fisioterapeuta") }),
    execute: async (input) => askPhysio(deps, input),
  });

export const specialistTools = (deps: SpecialistToolDeps) => ({
  ask_trainer: tool({
    description:
      "Delega en el entrenador: rutina, ejercicios, registro de entrenos (series, repeticiones y carga) y de otras " +
      "actividades (artes marciales, carrera…), progresión, historial y carga sugerida. No ve la conversación: escribe " +
      "una petición completa con lo que el usuario ha pedido, contado o cambiado, con sus cifras tal cual. Devuelve su " +
      "respuesta y, si ha guardado un borrador de rutina, su id. Con lesiones activas, el fisioterapeuta revisa el " +
      "borrador antes de que te llegue: `review` trae las rondas y los ejercicios que quedan con «Cuidado».",
    inputSchema: z.object({
      request: z.string().describe("Petición completa para el entrenador"),
      generic: z
        .boolean()
        .optional()
        .describe("true solo si la entrevista está pendiente y el usuario ha aceptado una rutina genérica"),
    }),
    execute: async (input) => askTrainer(deps, input),
  }),
  ask_physio: physioTool(deps),
});

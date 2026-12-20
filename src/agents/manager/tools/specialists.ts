import { tool } from "ai";
import { z } from "zod";
import type { Logger } from "../../../logger.ts";
import type { PhysioAnswer } from "../../physio/agent.ts";
import { isCreditExhausted } from "../../shared/errors.ts";
import type { ToolResult } from "../../shared/types.ts";
import type { TrainerAnswer } from "../../trainer/agent.ts";

export type SpecialistToolDeps = {
  trainer: { ask(request: string, options: { generic?: boolean }): Promise<TrainerAnswer> };
  physio: { ask(request: string): Promise<PhysioAnswer> };
  logger: Logger;
  turnStartedAt: Date;
};

/**
 * Delegates one request to a specialist. Failures come back as data the manager can explain, with
 * an exhausted credit named as such.
 */
export async function askSpecialist<T extends object>(
  deps: { logger: Logger },
  spec: { tool: string; name: string; request: unknown; ask: (request: string) => Promise<T>; logged?: (answer: T) => object },
): Promise<ToolResult<T>> {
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
    return {
      ok: false,
      error: isCreditExhausted(error)
        ? `Se ha agotado el crédito del modelo de lenguaje: el ${spec.name} no puede responder hasta que se renueve.`
        : `El ${spec.name} no ha podido responder ahora. Díselo al usuario y que lo intente en un momento.`,
    };
  }
}

export function askTrainer(
  deps: SpecialistToolDeps,
  input: { request?: unknown; generic?: unknown },
): Promise<ToolResult<TrainerAnswer>> {
  return askSpecialist(deps, {
    tool: "ask_trainer",
    name: "entrenador",
    request: input.request,
    ask: (request) => deps.trainer.ask(request, { generic: input.generic === true }),
    logged: (answer) => ({ draft: answer.draftPlanId !== null }),
  });
}

export function askPhysio(deps: SpecialistToolDeps, input: { request?: unknown }): Promise<ToolResult<PhysioAnswer>> {
  return askSpecialist(deps, {
    tool: "ask_physio",
    name: "fisioterapeuta",
    request: input.request,
    ask: (request) => deps.physio.ask(request),
    logged: (answer) => ({ injuries: answer.injuryIds.length }),
  });
}

export const specialistTools = (deps: SpecialistToolDeps) => ({
  ask_trainer: tool({
    description:
      "Delega en el entrenador: rutina, ejercicios, registro de entrenos (series, repeticiones y carga) y de otras " +
      "actividades (artes marciales, carrera…), progresión, historial y carga sugerida. No ve la conversación: escribe " +
      "una petición completa con lo que el usuario ha pedido, contado o cambiado, con sus cifras tal cual. Devuelve su " +
      "respuesta y, si ha guardado un borrador de rutina, su id.",
    inputSchema: z.object({
      request: z.string().describe("Petición completa para el entrenador"),
      generic: z
        .boolean()
        .optional()
        .describe("true solo si la entrevista está pendiente y el usuario ha aceptado una rutina genérica"),
    }),
    execute: async (input) => askTrainer(deps, input),
  }),
  ask_physio: tool({
    description:
      "Delega en el fisioterapeuta: lesiones, dolores y molestias. Registra la lesión, propone sus restricciones " +
      "(pendientes de que el usuario las confirme), las cambia o la da por resuelta. No diagnostica. No ve la " +
      "conversación: escribe una petición completa con lo que el usuario ha contado (zona, desde cuándo, cómo empezó, " +
      "si tiene diagnóstico). Devuelve su respuesta y los ids de las lesiones registradas o cambiadas.",
    inputSchema: z.object({ request: z.string().describe("Petición completa para el fisioterapeuta") }),
    execute: async (input) => askPhysio(deps, input),
  }),
});

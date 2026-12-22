import { tool } from "ai";
import { z } from "zod";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { describeRestrictions, injuryInputSchema, restrictionsSchema, type Injury } from "../../../domain/injuries.ts";
import {
  MOVEMENT_PATTERN_LABELS,
  MOVEMENT_PATTERNS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  routineConflicts,
  type Exercise,
  type RoutineConflict,
} from "../../../domain/training.ts";
import type { WebSearchSource } from "../../../web/search.ts";
import type { Logger } from "../../../logger.ts";
import type { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import type { InjuriesRepo, InjuryPatch } from "../../../storage/repos/injuries-repo.ts";
import type { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { StoredRoutinePlan } from "../../trainer/tools/index.ts";

export type PhysioToolDeps = {
  /** Web search, null without a key: required so that the app cannot forget to connect it. */
  webSearch: WebSearchSource | null;
  profiles: ProfileRepo;
  plans: PlansRepo;
  exercises: ExercisesRepo;
  injuries: InjuriesRepo;
  logger: Logger;
  timezone: string;
  now: () => Date;
};

function logged<R extends { ok: boolean }>(deps: PhysioToolDeps, name: string, result: R, extra: object = {}): R {
  deps.logger.info("tool_called", { tool: name, ok: result.ok, ...extra });
  return result;
}

function failed(deps: PhysioToolDeps, name: string, error: unknown, message: string) {
  deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
  return { ok: false as const, error: message };
}

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");

const today = (deps: PhysioToolDeps) => localIsoDate(deps.now(), deps.timezone);

/** An injury as the model reads it: the restrictions also in Spanish. */
export const injuryView = (injury: Injury) => ({
  id: injury.id,
  zone: injury.zone,
  description: injury.description,
  diagnosed: injury.diagnosed,
  diagnosis: injury.diagnosis,
  restrictions: injury.restrictions,
  restrictionsText: describeRestrictions(injury.restrictions),
  restrictionsConfirmed: injury.restrictionsConfirmed,
  status: injury.status,
  startedOn: injury.startedOn,
  resolvedOn: injury.resolvedOn,
});

/**
 * The exercises of the active routine that clash with this injury, by code. None if the injury is
 * resolved or there is no active routine. The routine is not retired: the manager offers to adapt it.
 */
function activeRoutineConflicts(deps: PhysioToolDeps, injury: Injury): RoutineConflict[] {
  if (injury.status !== "active") return [];
  const active = deps.plans.getActive("training");
  if (active === null) return [];
  const { plan } = active.content as StoredRoutinePlan;
  const catalog = (name: string): Exercise | null => deps.exercises.byKey(name);
  return routineConflicts(plan, catalog, [{ id: injury.id, zone: injury.zone, restrictions: injury.restrictions }]);
}

const CONFLICTS_NOTE =
  "La rutina activa tiene ejercicios que chocan con esta lesión: dilo en tu respuesta para que el manager ofrezca adaptarla.";

const futureDate = (field: string, date: string, local: string) =>
  `${field}: la fecha ${date} es futura (hoy es ${local}).`;

/**
 * Records an injury as the user tells it. Its restrictions apply from now on, although they stay
 * pending until the user confirms them through the manager.
 */
export function recordInjury(deps: PhysioToolDeps, input: unknown, onChanged?: (injuryId: number) => void) {
  const parsed = injuryInputSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "record_injury", { ok: false, error: `Lesión no válida. ${issuesOf(parsed.error)}` });
  const local = today(deps);
  if (parsed.data.startedOn !== undefined && parsed.data.startedOn > local) {
    return logged(deps, "record_injury", { ok: false, error: futureDate("startedOn", parsed.data.startedOn, local) });
  }
  try {
    const injuryId = deps.injuries.record(parsed.data, deps.now());
    onChanged?.(injuryId);
    const injury = deps.injuries.get(injuryId) as Injury;
    const conflicts = activeRoutineConflicts(deps, injury);
    return logged(deps, "record_injury", {
      ok: true as const,
      injuryId,
      restrictionsConfirmed: false as const,
      restrictionsText: describeRestrictions(injury.restrictions),
      activeRoutineConflicts: conflicts,
      ...(conflicts.length > 0 ? { note: CONFLICTS_NOTE } : {}),
    });
  } catch (error) {
    return failed(deps, "record_injury", error, "No se pudo guardar la lesión.");
  }
}

const updateInjurySchema = z
  .object({
    injuryId: z.number().int().positive(),
    description: z.string().trim().min(1).max(500).optional(),
    diagnosed: z.boolean().optional(),
    diagnosis: z.string().trim().min(1).max(200).nullable().optional(),
    restrictions: restrictionsSchema.optional(),
    resolved: z.boolean().optional(),
    resolvedOn: existingIsoDate.optional(),
  })
  .strict();

/**
 * Changes an injury: what the user tells, the diagnosis, the restrictions (which go back to pending
 * confirmation) or, when the user says they have recovered, its resolution (today by default).
 */
export function updateInjury(deps: PhysioToolDeps, input: unknown, onChanged?: (injuryId: number) => void) {
  const parsed = updateInjurySchema.safeParse(input);
  if (!parsed.success) return logged(deps, "update_injury", { ok: false, error: `Cambio no válido. ${issuesOf(parsed.error)}` });
  const { injuryId, resolved, resolvedOn, description, diagnosed, diagnosis, restrictions } = parsed.data;
  const patch: InjuryPatch = {};
  if (description !== undefined) patch.description = description;
  if (diagnosed !== undefined) patch.diagnosed = diagnosed;
  if (diagnosis !== undefined) patch.diagnosis = diagnosis;
  if (restrictions !== undefined) patch.restrictions = restrictions;
  const resolving = resolved === true || resolvedOn !== undefined;
  if (resolved === false && resolvedOn !== undefined) {
    return logged(deps, "update_injury", { ok: false, error: "resolvedOn solo vale para marcarla como resuelta (resolved: true)." });
  }
  if (Object.keys(patch).length === 0 && !resolving) {
    return logged(deps, "update_injury", { ok: false, error: "No hay nada que cambiar en la lesión." });
  }
  const local = today(deps);
  if (resolvedOn !== undefined && resolvedOn > local) {
    return logged(deps, "update_injury", { ok: false, error: futureDate("resolvedOn", resolvedOn, local) });
  }
  try {
    // The change and the resolution go together, in one transaction.
    const injury = deps.injuries.updateAndResolve(injuryId, patch, resolving ? (resolvedOn ?? local) : null, deps.now());
    if (injury === null) {
      return logged(deps, "update_injury", {
        ok: false,
        error: `No existe la lesión ${injuryId}. Consulta las registradas con list_injuries.`,
      });
    }
    onChanged?.(injuryId);
    const conflicts = activeRoutineConflicts(deps, injury);
    return logged(deps, "update_injury", {
      ok: true as const,
      injury: injuryView(injury),
      activeRoutineConflicts: conflicts,
      ...(conflicts.length > 0 ? { note: CONFLICTS_NOTE } : {}),
    });
  } catch (error) {
    return failed(deps, "update_injury", error, "No se pudo cambiar la lesión.");
  }
}

export function listInjuries(deps: PhysioToolDeps, input: unknown) {
  const parsed = z.object({ includeResolved: z.boolean().default(false) }).safeParse(input ?? {});
  if (!parsed.success) return logged(deps, "list_injuries", { ok: false, error: issuesOf(parsed.error) });
  try {
    const injuries = parsed.data.includeResolved ? deps.injuries.list() : deps.injuries.listActive();
    return logged(deps, "list_injuries", { ok: true as const, injuries: injuries.map(injuryView) });
  } catch (error) {
    return failed(deps, "list_injuries", error, "No se pudieron leer las lesiones.");
  }
}

const listed = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => `${value} (${labels[value]})`).join(", ");

/** The physio's tools. `onChanged` lets the agent report, from code, the injuries recorded or changed. */
export function createPhysioTools(deps: PhysioToolDeps, onChanged: (injuryId: number) => void) {
  const restrictions = z
    .object({
      avoidPatterns: z
        .array(z.enum(MOVEMENT_PATTERNS))
        .optional()
        .describe(`Patrones de movimiento que hay que evitar: ${listed(MOVEMENT_PATTERNS, MOVEMENT_PATTERN_LABELS)}`),
      avoidMuscleGroups: z
        .array(z.enum(MUSCLE_GROUPS))
        .optional()
        .describe(`Grupos musculares que no se deben trabajar: ${listed(MUSCLE_GROUPS, MUSCLE_GROUP_LABELS)}`),
      notes: z.string().optional().describe("Matices que las listas no recogen, en pocas palabras"),
    })
    .describe("Restricciones de las listas cerradas; el código rechaza la rutina que las incumple");
  return {
    record_injury: tool({
      description:
        "Registra una lesión o una molestia tal como la cuenta el usuario, con las restricciones que propones. Las " +
        "restricciones se aplican ya, aunque quedan pendientes de que el usuario las confirme a través del manager. " +
        "Devuelve, calculados por código, los ejercicios de la rutina activa que chocan con la lesión.",
      inputSchema: z.object({
        zone: z.string().describe("Zona del cuerpo, p. ej. «Rodilla izquierda»"),
        description: z.string().describe("Lo que cuenta el usuario, con sus palabras"),
        diagnosed: z.boolean().describe("Si un profesional sanitario ya la ha diagnosticado"),
        diagnosis: z.string().optional().describe("El diagnóstico que le dieron, tal cual; nunca uno tuyo"),
        restrictions,
        startedOn: z.string().optional().describe("Desde cuándo, AAAA-MM-DD, si lo dice; nunca una fecha futura"),
      }),
      execute: async (input) => recordInjury(deps, input, onChanged),
    }),
    update_injury: tool({
      description:
        "Cambia una lesión registrada: descripción, diagnóstico o restricciones (al cambiarlas vuelven a quedar " +
        "pendientes de confirmar). Con resolved: true la marca como resuelta, solo cuando el usuario dice que está " +
        "recuperado; la fecha es hoy salvo que diga otra.",
      inputSchema: z.object({
        injuryId: z.number().describe("Id de la lesión, del contexto o de list_injuries"),
        description: z.string().optional(),
        diagnosed: z.boolean().optional(),
        diagnosis: z.string().optional().describe("El diagnóstico que le dieron, tal cual"),
        restrictions: restrictions.optional().describe("Las restricciones completas, no solo lo que cambia"),
        resolved: z.boolean().optional().describe("true para marcarla como resuelta"),
        resolvedOn: z.string().optional().describe("Fecha de la recuperación, AAAA-MM-DD; sin ella, hoy"),
      }),
      execute: async (input) => updateInjury(deps, input, onChanged),
    }),
    list_injuries: tool({
      description: "Lista las lesiones activas con sus restricciones y, si se pide, también las resueltas.",
      inputSchema: z.object({ includeResolved: z.boolean().optional().describe("Incluir las resueltas") }),
      execute: async (input) => listInjuries(deps, input),
    }),
  };
}

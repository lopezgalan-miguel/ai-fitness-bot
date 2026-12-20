import { tool } from "ai";
import { z } from "zod";
import { newGoalPhasesSchema, PHASE_ENERGY, type GoalPhases } from "../../../domain/goal-phases.ts";
import type { Logger } from "../../../logger.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { ToolResult } from "../../shared/types.ts";

export type GoalPhasesDeps = { goalPhases: GoalPhasesRepo; logger: Logger };
type GoalPhasesView = { goalPhases: GoalPhases | null };

export function getGoalPhases(deps: GoalPhasesDeps): ToolResult<GoalPhasesView> {
  try {
    const goalPhases = deps.goalPhases.get();
    deps.logger.info("tool_called", { tool: "get_goal_phases", ok: true });
    return { ok: true, goalPhases };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "get_goal_phases", detail: (error as Error).message });
    return { ok: false, error: "No se pudieron leer las fases del objetivo." };
  }
}

export function setGoalPhases(deps: GoalPhasesDeps, input: unknown): ToolResult<GoalPhasesView> {
  const parsed = newGoalPhasesSchema.safeParse(input);
  if (!parsed.success) {
    deps.logger.info("tool_called", { tool: "set_goal_phases", ok: false });
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    return { ok: false, error: `Fases no válidas. ${issues.join("; ")}` };
  }
  try {
    const goalPhases = deps.goalPhases.save(parsed.data);
    deps.logger.info("tool_called", { tool: "set_goal_phases", ok: true, phases: goalPhases.phases.length });
    return { ok: true, goalPhases };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "set_goal_phases", detail: (error as Error).message });
    return { ok: false, error: "No se pudieron guardar las fases del objetivo." };
  }
}

export const getGoalPhasesTool = (deps: GoalPhasesDeps) =>
  tool({
    description: "Lee el objetivo final del usuario, sus fases y cuál está activa.",
    inputSchema: z.object({}),
    execute: async () => getGoalPhases(deps),
  });

export const setGoalPhasesTool = (deps: GoalPhasesDeps) =>
  tool({
    description:
      "Guarda el objetivo final y sus fases (de 1 a 6, en orden) y marca la activa (índice desde 0; " +
      "por defecto la primera). Llámala solo cuando el usuario haya aceptado esas fases. Sustituye " +
      "las fases anteriores.",
    inputSchema: z.object({
      finalGoal: z.string().describe("Objetivo final en palabras del usuario"),
      phases: z
        .array(
          z.object({
            name: z.string(),
            focus: z.string(),
            energy: z.string().describe(`Balance calórico de la fase: ${PHASE_ENERGY.join(", ")}`),
            approxWeeks: z.number().optional(),
          }),
        )
        .describe("Fases en orden: nombre, enfoque, balance calórico y semanas aproximadas"),
      activePhase: z.number().optional().describe("Índice de la fase activa, desde 0"),
    }),
    execute: async (input) => setGoalPhases(deps, input),
  });

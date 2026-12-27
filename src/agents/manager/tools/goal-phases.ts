import { tool } from "ai";
import { z } from "zod";
import { dropsWeightGoal, isNewFinalGoal, newGoalPhasesSchema, PHASE_ENERGY, type GoalPhases } from "../../../domain/goal-phases.ts";
import type { Logger } from "../../../logger.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { mergeProfile } from "../../../domain/profile.ts";
import type { ToolResult } from "../../shared/types.ts";

export type GoalPhasesDeps = { goalPhases: GoalPhasesRepo; goals: GoalsRepo; profiles: ProfileRepo; logger: Logger };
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

/** Another goal takes the old weight goal with it: the specialists would plan the new phase for it. */
export function setGoalPhases(deps: GoalPhasesDeps, input: unknown): ToolResult<GoalPhasesView & { weightGoalRetired?: true }> {
  const parsed = newGoalPhasesSchema.safeParse(input);
  if (!parsed.success) {
    deps.logger.info("tool_called", { tool: "set_goal_phases", ok: false });
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    return { ok: false, error: `Fases no válidas. ${issues.join("; ")}` };
  }
  try {
    const before = deps.goalPhases.get();
    const goalPhases = deps.goalPhases.save(parsed.data);
    const retired = before !== null && dropsWeightGoal(before, goalPhases) && deps.goals.retireCurrent() > 0;
    // The profile says the goal too, and the specialists read it.
    if (before !== null && isNewFinalGoal(before, goalPhases)) {
      deps.profiles.save(mergeProfile(deps.profiles.get(), { goal: goalPhases.finalGoal }));
    }
    deps.logger.info("tool_called", { tool: "set_goal_phases", ok: true, phases: goalPhases.phases.length });
    return { ok: true, goalPhases, ...(retired ? { weightGoalRetired: true as const } : {}) };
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
      "las fases anteriores. Si cambia el objetivo final o la fase activa, el objetivo de peso anterior deja de valer " +
      "(weightGoalRetired): acuerda otro con propose_goal.",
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

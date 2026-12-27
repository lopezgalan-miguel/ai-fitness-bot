import { tool } from "ai";
import { z } from "zod";
import type { Criteria } from "../../../domain/criteria.ts";
import { checkTargetWeight, checkWeightGoal, managerGoalInputSchema, type Goal } from "../../../domain/goals.ts";
import type { Logger } from "../../../logger.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { ProposalCheck } from "../../shared/proposals.ts";
import type { ToolResult } from "../../shared/types.ts";

export type GoalToolDeps = {
  profiles: ProfileRepo;
  goalPhases: GoalPhasesRepo;
  goals: GoalsRepo;
  /** null while config/criteria.json is missing or invalid. */
  criteria: Criteria | null;
  logger: Logger;
  /** When the current turn began: a goal proposed before it is one the user has already seen. */
  turnStartedAt: Date;
  proposals?: ProposalCheck;
};

export const MISSING_CRITERIA_ERROR =
  "Faltan los criterios profesionales (config/criteria.json), así que todavía no se pueden fijar objetivos. " +
  "Díselo al usuario y sigue con lo demás.";

function failed(deps: GoalToolDeps, toolName: string, error: unknown, message: string) {
  deps.logger.error("tool_failed", { tool: toolName, detail: (error as Error).message });
  return { ok: false as const, error: message };
}

function rejected(deps: GoalToolDeps, reason: string, error: string) {
  deps.logger.info("tool_called", { tool: "propose_goal", ok: false, reason });
  return { ok: false as const, error };
}

export function proposeGoal(
  deps: GoalToolDeps,
  input: unknown,
): ToolResult<{ goal: Goal; weeklyRatePct: number; weeklyRateKg: number; note?: string }> {
  const parsed = managerGoalInputSchema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`);
    return rejected(deps, "invalid_input", `Objetivo no válido. ${issues.join("; ")}`);
  }
  if (deps.criteria === null) return rejected(deps, "missing_criteria", MISSING_CRITERIA_ERROR);
  try {
    const phases = deps.goalPhases.get();
    if (phases === null) {
      return rejected(deps, "missing_phases", "Primero acuerda y guarda las fases del objetivo.");
    }
    const startKg = deps.profiles.get()?.weightKg;
    if (startKg === undefined) {
      return rejected(deps, "missing_weight", "Falta el peso actual del usuario en el perfil.");
    }

    const { heightCm, sex, bodyFatPct } = deps.profiles.get() ?? {};
    if (heightCm === undefined) {
      return rejected(deps, "missing_height", "Falta la altura del usuario en el perfil: sin ella no se puede comprobar que el peso objetivo es saludable.");
    }
    const unhealthy = checkTargetWeight(
      { startKg, targetKg: parsed.data.targetWeightKg, heightCm, sex, bodyFatPct },
      deps.criteria.bodyComposition,
    );
    if (unhealthy !== null) return rejected(deps, "unhealthy_target", unhealthy);

    const today = deps.turnStartedAt.toISOString().slice(0, 10);
    const check = checkWeightGoal({
      startKg,
      targetKg: parsed.data.targetWeightKg,
      today,
      deadline: parsed.data.deadline,
      limits: deps.criteria.goals,
    });
    if (!check.ok) return rejected(deps, "not_achievable", check.error);
    const id = deps.goals.propose(
      {
        agent: "manager",
        phaseIndex: phases.activePhase,
        metric: "weight",
        startValue: startKg,
        targetValue: parsed.data.targetWeightKg,
        unit: "kg",
        deadline: parsed.data.deadline,
      },
      deps.turnStartedAt,
    );
    deps.logger.info("tool_called", { tool: "propose_goal", ok: true });
    return {
      ok: true,
      goal: deps.goals.get(id) as Goal,
      weeklyRatePct: check.weeklyRatePct,
      weeklyRateKg: check.weeklyRateKg,
      ...(check.note === undefined ? {} : { note: check.note }),
    };
  } catch (error) {
    return failed(deps, "propose_goal", error, "No se pudo guardar la propuesta de objetivo.");
  }
}

export function confirmGoal(deps: GoalToolDeps, input: { goalId: number }): ToolResult<{ goal: Goal }> {
  try {
    const goal = deps.goals.get(input.goalId);
    if (goal === null || goal.status !== "proposed") {
      deps.logger.info("tool_called", { tool: "confirm_goal", ok: false });
      return { ok: false, error: "No hay ninguna propuesta de objetivo con ese id." };
    }
    if (Date.parse(goal.proposedAt) >= deps.turnStartedAt.getTime()) {
      deps.logger.info("tool_called", { tool: "confirm_goal", ok: false, reason: "same_turn" });
      return {
        ok: false,
        error: "El objetivo se acaba de proponer: preséntaselo al usuario y espera a que lo confirme.",
      };
    }
    const unseen = deps.proposals?.check({ kind: "goal", id: goal.id, changedAt: goal.proposedAt }) ?? null;
    if (unseen !== null) {
      deps.logger.info("tool_called", { tool: "confirm_goal", ok: false, reason: "not_seen" });
      return { ok: false, error: unseen };
    }
    deps.goals.activate(goal.id, deps.turnStartedAt);
    deps.logger.info("tool_called", { tool: "confirm_goal", ok: true });
    return { ok: true, goal: deps.goals.get(goal.id) as Goal };
  } catch (error) {
    return failed(deps, "confirm_goal", error, "No se pudo confirmar el objetivo.");
  }
}

export function getGoals(deps: GoalToolDeps): ToolResult<{ goals: Goal[] }> {
  try {
    deps.logger.info("tool_called", { tool: "get_goals", ok: true });
    return { ok: true, goals: deps.goals.listCurrent() };
  } catch (error) {
    return failed(deps, "get_goals", error, "No se pudieron leer los objetivos.");
  }
}

export const goalTools = (deps: GoalToolDeps) => ({
  propose_goal: tool({
    description:
      "Propone el objetivo SMART de la fase activa: peso objetivo en kg y fecha límite (AAAA-MM-DD), " +
      "normalmente el fin de la fase. El peso de partida sale del perfil. Valida que el ritmo sea " +
      "alcanzable según los criterios profesionales y lo guarda como propuesta, sin fijarlo; una propuesta " +
      "nueva sustituye a las anteriores. Devuelve el ritmo semanal en % y en kg; si no es alcanzable, " +
      "devuelve el objetivo más cercano posible y la fecha más temprana. Usa esas cifras tal cual.",
    inputSchema: z.object({
      targetWeightKg: z.number().describe("Peso objetivo en kg"),
      deadline: z.string().describe("Fecha límite AAAA-MM-DD"),
    }),
    execute: async (input) => proposeGoal(deps, input),
  }),
  confirm_goal: tool({
    description:
      "Fija un objetivo propuesto. Úsala solo cuando el usuario haya confirmado de forma explícita, " +
      "en su último mensaje, una propuesta que ya vio en un mensaje anterior.",
    inputSchema: z.object({ goalId: z.number().describe("Id de la propuesta") }),
    execute: async (input) => confirmGoal(deps, input),
  }),
  get_goals: tool({
    description: "Lista los objetivos propuestos y activos del usuario.",
    inputSchema: z.object({}),
    execute: async () => getGoals(deps),
  }),
});

import { formatLocalDate, formatNumber } from "./pdf/document.ts";
import { PHASE_ENERGY_ES, type GoalPhases } from "./domain/goal-phases.ts";
import type { Goal } from "./domain/goals.ts";

/** /meta by code: the goal, its active phase and its weight, and the question. Without `showWeight`, no weight. */
export function goalText(input: { phases: GoalPhases | null; goals: Goal[]; profileGoal: string | undefined; showWeight: boolean }): string {
  const { phases, goals, profileGoal, showWeight } = input;
  const lines = [`Tu meta: ${phases?.finalGoal ?? profileGoal ?? "todavía sin acordar"}`];
  if (phases !== null) {
    const phase = phases.phases[phases.activePhase];
    if (phase !== undefined) {
      const energy = phase.energy === undefined ? "" : ` (${PHASE_ENERGY_ES[phase.energy]})`;
      lines.push(`- Fase ${phases.activePhase + 1} de ${phases.phases.length}: ${phase.name}${energy}.`);
    }
    const weight = goals.find((g) => g.status === "active" && g.metric === "weight" && g.phaseIndex === phases.activePhase);
    if (showWeight && weight !== undefined) {
      lines.push(`- Objetivo de peso: ${formatNumber(weight.targetValue)} ${weight.unit} antes del ${formatLocalDate(weight.deadline)}.`);
    }
  }
  return `${lines.join("\n")}\n\n¿A qué meta quieres cambiar? Dímelo con tus palabras, por ejemplo «perder peso» o «ganar músculo». Si te vale esta, no hace falta que hagas nada.`;
}

import type { Goal } from "./goals.ts";
import type { GoalPhases } from "./goal-phases.ts";
import { missingProfileFields, type Profile } from "./profile.ts";

export type OnboardingStatus = { complete: boolean; missing: string[] };

/**
 * The interview is complete when the profile is, the phases are agreed with their energy type and
 * the active phase has a confirmed SMART goal. Until then a diet or a routine can only be generic,
 * and only if the user accepts it.
 */
export function onboardingStatus(input: {
  profile: Profile | null;
  phases: GoalPhases | null;
  goals: Goal[];
  criteriaAvailable: boolean;
}): OnboardingStatus {
  const missing: string[] = [];
  const fields = missingProfileFields(input.profile);
  if (fields.length > 0) missing.push(`datos del perfil: ${fields.join(", ")}`);
  if (input.phases === null) missing.push("fases del objetivo");
  else if (input.phases.phases[input.phases.activePhase]?.energy === undefined) {
    missing.push("tipo de la fase activa (déficit, mantenimiento o superávit)");
  }
  const activePhase = input.phases?.activePhase;
  const confirmed = input.goals.some((g) => g.status === "active" && g.phaseIndex === activePhase);
  if (!confirmed) {
    missing.push(input.criteriaAvailable ? "objetivo SMART confirmado de la fase activa" : "objetivo SMART (espera a los criterios profesionales)");
  }
  return { complete: missing.length === 0, missing };
}

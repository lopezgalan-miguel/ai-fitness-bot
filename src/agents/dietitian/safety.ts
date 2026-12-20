import type { Criteria } from "../../domain/criteria.ts";
import { PHASE_ENERGY, type PhaseEnergy } from "../../domain/goal-phases.ts";
import { checkDailyDeficit, resolveSettings } from "../../domain/nutrition.ts";
import type { Logger } from "../../logger.ts";
import type { PlansRepo, StoredPlan } from "../../storage/repos/plans-repo.ts";
import type { StoredDietPlan } from "./tools/index.ts";

const isEnergy = (value: unknown): value is PhaseEnergy => PHASE_ENERGY.includes(value as PhaseEnergy);

/**
 * null when every value a diet was made with is inside the author's current healthy ranges.
 * A diet that does not record its values cannot be checked, so it is not trusted either.
 */
export function dietRangeProblem(content: StoredDietPlan, criteria: Criteria): string | null {
  const { settings, energy, tdee } = content;
  if (settings === undefined || !isEnergy(energy) || (energy === "deficit" && tdee === undefined)) {
    return "Se hizo antes de que existieran los rangos saludables y no se puede comprobar.";
  }
  const resolved = resolveSettings(energy, criteria.nutrition, {
    ...(settings.energyPct === null ? {} : { energyPct: settings.energyPct }),
    proteinGPerKg: settings.proteinGPerKg,
    fatPctOfCalories: settings.fatPctOfCalories,
  });
  if (!resolved.ok) return resolved.error;
  return energy === "deficit" ? checkDailyDeficit(tdee!, content.targets.targetKcal, criteria.nutrition.maxDailyDeficitKcal) : null;
}

/**
 * Retires at once the active diet and every pending draft made with a value outside the ranges,
 * whoever confirmed it: a diet outside the healthy ranges never continues. Returns, in Spanish,
 * what was retired and why, for the manager to tell the user.
 */
export function retireOutOfRangeDiets(plans: PlansRepo, criteria: Criteria, logger: Logger): string[] {
  const notices: string[] = [];
  const check = (plan: StoredPlan | null, label: (version: number) => string) => {
    if (plan === null) return;
    const problem = dietRangeProblem(plan.content as StoredDietPlan, criteria);
    if (problem === null) return;
    plans.retire(plan.id);
    logger.warn("diet_retired_out_of_range", { planId: plan.id, status: plan.status });
    notices.push(`${label(plan.version)}: ${problem}`);
  };
  check(plans.getActive("diet"), (v) => `Dieta activa (versión ${v}) retirada`);
  for (const draft of plans.listDrafts("diet")) check(draft, (v) => `Borrador de dieta (versión ${v}) retirado`);
  return notices;
}

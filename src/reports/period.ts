import type { StoredDietPlan } from "../agents/dietitian/tools/index.ts";
import type { StoredRoutinePlan } from "../agents/trainer/tools/index.ts";
import type { DateRange } from "../domain/checkin.ts";
import type { Criteria } from "../domain/criteria.ts";
import { localIsoDate } from "../domain/dates.ts";
import { rangeName, summarizeMeals, summarizeTraining, type MealReport, type TrainingReport } from "../domain/period-report.ts";
import { BODY_PAUSE_SETTING } from "../progress/record.ts";
import { signed } from "../progress/evolution.ts";
import type { DayMarksRepo } from "../storage/repos/day-marks-repo.ts";
import type { MealsRepo } from "../storage/repos/meals-repo.ts";
import type { MeasurementsRepo } from "../storage/repos/measurements-repo.ts";
import type { PlansRepo, PlanType } from "../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../storage/repos/profile-repo.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";
import type { WorkoutsRepo } from "../storage/repos/workouts-repo.ts";

export type PeriodDeps = {
  plans: PlansRepo;
  meals: MealsRepo;
  workouts: WorkoutsRepo;
  marks: DayMarksRepo;
  profiles: ProfileRepo;
  measurements: MeasurementsRepo;
  settings: SettingsRepo;
  /** Null while config/criteria.json is missing. */
  criteria: Criteria | null;
  timezone: string;
};

/** Null: nothing logged or, for the meals, tracking paused for the user's health. `energy` false: no calories anywhere. */
export type PeriodData = { range: DateRange; meals: MealReport | null; training: TrainingReport | null; energy: boolean };

/** How far from the target a day still counts as on it, without criteria. */
const DEFAULT_TOLERANCE_PCT = 10;

/** The plan of a type active on each date: the last one activated up to then, unless it was retired. */
function planByDate(plans: PlansRepo, type: PlanType, timezone: string) {
  const local = (instant: string) => localIsoDate(new Date(instant), timezone);
  const history = plans.activated(type).map(({ content, activatedAt, retiredAt }) => ({
    content,
    from: local(activatedAt as string),
    retired: retiredAt === null ? null : local(retiredAt),
  }));
  return (date: string): unknown => {
    const plan = history.findLast(({ from }) => from <= date);
    return plan === undefined || (plan.retired !== null && plan.retired <= date) ? null : plan.content;
  };
}

export function periodData(deps: PeriodDeps, range: DateRange, now: Date): PeriodData {
  const { timezone } = deps;
  const today = localIsoDate(now, timezone);
  const energy = deps.settings.get(BODY_PAUSE_SETTING) === null;
  const dietOn = planByDate(deps.plans, "diet", timezone);
  const routineOn = planByDate(deps.plans, "training", timezone);
  const eaten = deps.meals
    .listConfirmed(range.from, range.to, timezone)
    .map((meal) => ({ date: localIsoDate(new Date(meal.eatenAt), timezone), totals: meal.totals }));
  const weights = deps.measurements.list().filter((m) => m.weightKg !== undefined);
  const training = summarizeTraining({
    range,
    today,
    sessions: deps.workouts.sessions({ fromDate: range.from }),
    activities: deps.workouts.activities({ fromDate: range.from }),
    planOn: (date) => (routineOn(date) as StoredRoutinePlan | null)?.plan ?? null,
    weightOn: (date) => (weights.findLast((m) => m.date <= date) ?? weights[0])?.weightKg ?? deps.profiles.get()?.weightKg ?? null,
    notTrained: deps.marks.dates("no_training", range.from, range.to),
  });
  return {
    range,
    energy,
    meals:
      !energy || eaten.length === 0
        ? null
        : summarizeMeals({
            range,
            today,
            meals: eaten,
            targetOn: (date) => (dietOn(date) as StoredDietPlan | null)?.targets ?? null,
            closed: deps.marks.dates("meals_closed", range.from, range.to),
            tolerancePct: deps.criteria?.nutrition.kcalTolerancePct ?? DEFAULT_TOLERANCE_PCT,
          }),
    // With a routine and nothing trained there is still something to tell.
    training: training.trainedDays === 0 && training.planned === null ? null : training,
  };
}

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** The report in a few lines, by code: what goes with the PDFs. */
export function periodText({ range, meals, training, energy }: PeriodData): string {
  const name = rangeName(range);
  const period = name.startsWith("del ") ? name : `de ${name}`;
  if (meals === null && training === null) return `No hay nada apuntado ${name.startsWith("del ") ? name : `en ${name}`}, así que no hay informe que enviarte.`;
  const lines = [`Aquí tienes tu informe ${period}:`];
  if (meals !== null) {
    const parts = [`${meals.loggedDays} de ${plural(meals.loggedDays + meals.missingDays, "día apuntado", "días apuntados")}`];
    if (meals.average !== null) parts.push(`media de ${Math.round(meals.average.kcal)} kcal al día`);
    if (meals.averageDeviationKcal !== null && meals.averageDeviationPct !== null) {
      parts.push(`${signed(Math.round(meals.averageDeviationKcal))} kcal de media frente a tu objetivo (${signed(meals.averageDeviationPct)} %)`);
      parts.push(`${meals.within} de ${plural(meals.comparedDays, "día", "días")} dentro del objetivo`);
    }
    lines.push(`- Comidas: ${parts.join("; ")}.`);
  }
  if (training !== null) {
    const parts = [plural(training.trainedDays, "día entrenado", "días entrenados")];
    if (training.planned !== null) parts.push(`${training.planned.done} de ${plural(training.planned.total, "sesión prevista", "sesiones previstas")}`);
    if (energy && training.kcal !== null) parts.push(`unas ${training.kcal} kcal gastadas`);
    lines.push(`- Entrenos: ${parts.join("; ")}.`);
  }
  return lines.join("\n");
}

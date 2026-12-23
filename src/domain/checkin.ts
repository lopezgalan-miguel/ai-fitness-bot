import { z } from "zod";
import type { Criteria } from "./criteria.ts";
import type { Totals } from "./diet.ts";
import { weeklyPace, type Goal } from "./goals.ts";
import { shiftDate, weekdayOf } from "./schedule.ts";
import type { RoutinePlan } from "./training.ts";

const score = z.number().int().min(1).max(5);

/** What the user answers: the weight, four scores from 1 (very low) to 5 (very high) and free text. */
export const checkinAnswersSchema = z
  .object({
    weightKg: z.number().min(30).max(300).optional(),
    adherence: score.optional(),
    energy: score.optional(),
    hunger: score.optional(),
    sleep: score.optional(),
    discomfort: z.string().trim().min(1).max(500).optional(),
    notes: z.string().trim().min(1).max(500).optional(),
  })
  .strict()
  .refine((answers) => Object.values(answers).some((value) => value !== undefined), "Falta al menos una respuesta");
export type CheckinAnswers = z.infer<typeof checkinAnswersSchema>;

export const ADJUSTMENT_AREAS = ["diet", "training", "goal", "other"] as const;
export type Adjustment = { area: (typeof ADJUSTMENT_AREAS)[number]; change: string };

export type DateRange = { from: string; to: string };

/** The seven full days before a check-in: its own day has just begun. */
export function weekRange(date: string): DateRange {
  return { from: shiftDate(date, -7), to: shiftDate(date, -1) };
}

export type MealAverages = { days: number; average: Totals };
/**
 * The week a check-in looks at. `plannedSessions` is null without a routine, or if it began within the
 * week; `target` is that of the diet active then, so a later diet does not rewrite an old week.
 */
export type CheckinWeek = DateRange & {
  strengthSessions: number;
  activities: number;
  plannedSessions: number | null;
  meals: MealAverages | null;
  target: { kcal: number; proteinG: number } | null;
};

/** Sessions the routine asked for within a range. If it began within it, the sessions before were not its own: unknown. */
export function plannedSessions(plan: RoutinePlan, activeSince: string, { from, to }: DateRange): number | null {
  if (activeSince > from) return null;
  const weekdays = plan.days.flatMap((day) => day.weekday ?? []);
  if (weekdays.length === 0) return plan.sessionsPerWeek ?? null;
  let count = 0;
  for (let date = from; date <= to; date = shiftDate(date, 1)) {
    if (weekdays.includes(weekdayOf(date))) count += 1;
  }
  return count;
}

const es = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 2 });
const round1 = (value: number) => Math.round(value * 10) / 10;

/** The average day among those with meals logged: a day without any says nothing. */
export function mealAverages(meals: readonly { date: string; totals: Totals }[]): MealAverages | null {
  const days = new Set(meals.map((meal) => meal.date)).size;
  if (days === 0) return null;
  const mean = (key: keyof Totals) => round1(meals.reduce((sum, { totals }) => sum + totals[key], 0) / days);
  return { days, average: { kcal: mean("kcal"), proteinG: mean("proteinG"), carbsG: mean("carbsG"), fatG: mean("fatG") } };
}

export type GoalEvaluation = {
  goalId: number;
  status: "achieved" | "on_track" | "at_risk";
  /** % of today's weight a week still needed; null once the deadline has passed. */
  weeklyRatePct: number | null;
  /** Why it is at risk, in Spanish. */
  reasons: string[];
};

/**
 * How the weight goal is going: at risk if the pace needed from today is over the author's maximum,
 * or if the weight has not come closer to the target since the previous check-in.
 */
export function evaluateWeightGoal(input: {
  goal: Pick<Goal, "id" | "startValue" | "targetValue" | "deadline">;
  weightKg: number;
  previousKg: number | null;
  today: string;
  limits: Criteria["goals"];
}): GoalEvaluation {
  const { goal, weightKg, previousKg, today, limits } = input;
  const { targetValue: target, startValue: start } = goal;
  const pace = weeklyPace({ startKg: weightKg, targetKg: target, today, deadline: goal.deadline });
  const weeklyRatePct = pace.weeks > 0 ? pace.weeklyRatePct : null;
  const reached = target < start ? weightKg <= target : target > start && weightKg >= target;
  if (reached) return { goalId: goal.id, status: "achieved", weeklyRatePct: weeklyRatePct === null ? null : 0, reasons: [] };

  const { max } = target < weightKg ? limits.weeklyWeightLossPct : limits.weeklyWeightGainPct;
  // Keeping a weight: at the deadline it is kept if one week at a healthy pace covers the difference.
  if (target === start && weeklyRatePct === null && (Math.abs(weightKg - target) / weightKg) * 100 <= max) {
    return { goalId: goal.id, status: "achieved", weeklyRatePct, reasons: [] };
  }
  const reasons: string[] = [];
  if (weeklyRatePct === null) reasons.push(`Ha llegado la fecha límite (${goal.deadline}) sin alcanzar los ${es.format(target)} kg.`);
  else if (weeklyRatePct > max) {
    reasons.push(`Para llegar a tiempo haría falta un ritmo del ${es.format(weeklyRatePct)} % semanal; el máximo saludable es ${es.format(max)} %.`);
  }
  if (target !== start && previousKg !== null && Math.abs(weightKg - target) >= Math.abs(previousKg - target)) {
    reasons.push(`No se ha acercado al objetivo desde el check-in anterior: de ${es.format(previousKg)} kg a ${es.format(weightKg)} kg.`);
  }
  return { goalId: goal.id, status: reasons.length === 0 ? "on_track" : "at_risk", weeklyRatePct, reasons };
}

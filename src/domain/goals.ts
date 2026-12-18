import { z } from "zod";
import type { Criteria } from "./criteria.ts";

export const GOAL_AGENTS = ["manager", "dietitian", "trainer"] as const;
export type GoalAgent = (typeof GOAL_AGENTS)[number];

/** proposed → active (confirmed by the user) → achieved | missed; replaced when a newer one is confirmed. */
export const GOAL_STATUSES = ["proposed", "active", "achieved", "missed", "replaced"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD");

/** What the manager proposes: the body metric of the active phase. Only weight is measurable in v1. */
export const managerGoalInputSchema = z
  .object({
    targetWeightKg: z.number().min(30).max(300),
    deadline: isoDate,
  })
  .strict();

export type ManagerGoalInput = z.infer<typeof managerGoalInputSchema>;

/** A stored SMART goal: specific (metric), measurable (values and unit), time-bound (deadline). */
export type Goal = {
  id: number;
  agent: GoalAgent;
  phaseIndex: number;
  metric: string;
  startValue: number;
  targetValue: number;
  unit: string;
  deadline: string;
  status: GoalStatus;
  proposedAt: string;
  confirmedAt: string | null;
};

const DAY_MS = 86_400_000;
const round4 = (value: number) => Math.round(value * 10_000) / 10_000;

export type WeightGoalCheck =
  | { ok: true; weeklyRatePct: number }
  | { ok: false; error: string; weeklyRatePct: number; maxWeeklyRatePct?: number };

/**
 * Achievable: the weekly change, as a percentage of the starting weight, must stay within
 * the author's limit for that direction (loss or gain).
 */
export function checkWeightGoal(input: {
  startKg: number;
  targetKg: number;
  today: string;
  deadline: string;
  limits: Criteria["goals"];
}): WeightGoalCheck {
  const { startKg, targetKg, today, deadline, limits } = input;
  const weeks = (Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / (7 * DAY_MS);
  if (!(weeks >= 1)) {
    return { ok: false, error: "La fecha límite debe estar al menos a una semana vista.", weeklyRatePct: 0 };
  }
  const weeklyRatePct = round4((Math.abs(targetKg - startKg) / startKg) * 100 / weeks);
  const losing = targetKg < startKg;
  const maxWeeklyRatePct = losing ? limits.maxWeeklyWeightLossPct : limits.maxWeeklyWeightGainPct;
  if (weeklyRatePct > maxWeeklyRatePct) {
    return {
      ok: false,
      error:
        `Ritmo de ${losing ? "pérdida" : "ganancia"} de ${weeklyRatePct.toFixed(2)} % del peso por semana; ` +
        `el máximo del autor es ${maxWeeklyRatePct} %. Alarga la fecha límite o ajusta el peso objetivo.`,
      weeklyRatePct,
      maxWeeklyRatePct,
    };
  }
  return { ok: true, weeklyRatePct };
}

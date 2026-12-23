import { z } from "zod";
import type { Criteria } from "./criteria.ts";
import { existingIsoDate } from "./dates.ts";

export const GOAL_AGENTS = ["manager", "dietitian", "trainer"] as const;
export type GoalAgent = (typeof GOAL_AGENTS)[number];

/** proposed → active (confirmed by the user) → achieved | missed; replaced when a newer one is confirmed. */
export const GOAL_STATUSES = ["proposed", "active", "achieved", "missed", "replaced"] as const;
export type GoalStatus = (typeof GOAL_STATUSES)[number];


/** What the manager proposes: the body metric of the active phase. Only weight is measurable in v1. */
export const managerGoalInputSchema = z
  .object({
    targetWeightKg: z.number().min(30).max(300),
    deadline: existingIsoDate,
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

const round1Toward = (value: number, start: number) =>
  // Rounds to 0.1 kg towards the starting weight, so the suggestion stays achievable.
  value < start ? Math.ceil(value * 10) / 10 : Math.floor(value * 10) / 10;

function addDays(isoDate: string, days: number): string {
  return new Date(Date.parse(`${isoDate}T00:00:00Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

export type WeightGoalCheck =
  /** `note`: the pace is safe but below the author's recommended minimum. */
  | { ok: true; weeklyRatePct: number; weeklyRateKg: number; note?: string }
  | {
      ok: false;
      error: string;
      weeklyRatePct: number;
      maxWeeklyRatePct?: number;
      closestTargetKg?: number;
      earliestDeadline?: string;
    };

/**
 * Healthy: a target weight is never under the minimum BMI. Losing weight towards health is accepted even
 * if the target is still overweight. Gaining into overweight needs a body fat measurement under the
 * obesity threshold, because BMI alone cannot tell muscle from fat. null when the target is healthy.
 */
export function checkTargetWeight(
  input: { startKg: number; targetKg: number; heightCm: number; sex?: "M" | "F"; bodyFatPct?: number },
  body: Criteria["bodyComposition"],
): string | null {
  const { startKg, targetKg, heightCm, sex, bodyFatPct } = input;
  const heightM2 = (heightCm / 100) ** 2;
  const bmi = Math.round((targetKg / heightM2) * 10) / 10;
  const atTarget = `Un peso de ${targetKg} kg con ${heightCm} cm da un IMC de ${bmi}`;
  if (targetKg / heightM2 < body.minTargetBmi) {
    const lowest = Math.ceil(body.minTargetBmi * heightM2 * 10) / 10;
    return `${atTarget}, por debajo del mínimo saludable (${body.minTargetBmi}). El objetivo más bajo posible es ${lowest} kg.`;
  }
  if (targetKg <= startKg || targetKg / heightM2 < body.overweightBmi) return null;
  if (bodyFatPct === undefined) {
    return (
      `${atTarget}. Para ganar peso por encima de IMC ${body.overweightBmi} hace falta una medición de grasa corporal ` +
      `(bioimpedancia u otra) que muestre que no es grasa: sin ella, el objetivo más alto es ` +
      `${(Math.ceil(body.overweightBmi * heightM2 * 10) - 1) / 10} kg.`
    );
  }
  // Without the sex, the stricter (lower) threshold applies.
  const threshold = sex === undefined ? Math.min(body.obesityBodyFatPct.M, body.obesityBodyFatPct.F) : body.obesityBodyFatPct[sex];
  if (bodyFatPct < threshold) return null;
  return (
    `${atTarget}, con una grasa corporal del ${bodyFatPct} %, igual o por encima del umbral de obesidad (${threshold} %): ` +
    `no se puede fijar un objetivo de ganar peso por encima de IMC ${body.overweightBmi}.`
  );
}

/** Weeks left and the weekly change needed, as % of `startKg` and in kg. Numbers for the model come from here. */
export function weeklyPace(input: { startKg: number; targetKg: number; today: string; deadline: string }) {
  const { startKg, targetKg, today, deadline } = input;
  const weeks = (Date.parse(`${deadline}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / (7 * DAY_MS);
  const changeKg = Math.abs(targetKg - startKg);
  return {
    weeks,
    changeKg,
    weeklyRatePct: weeks > 0 ? round4(((changeKg / startKg) * 100) / weeks) : 0,
    weeklyRateKg: weeks > 0 ? Math.round((changeKg / weeks) * 100) / 100 : 0,
  };
}

/**
 * Achievable: the weekly change, as a percentage of the starting weight, must not exceed the
 * maximum of the author's healthy range for that direction (loss or gain). A slower pace is safe:
 * it is accepted with a note. Every number the model may show the
 * user comes from here: pace in % and kg, and, when the goal is too fast, the closest target
 * for that deadline and the earliest deadline for that target.
 */
export function checkWeightGoal(input: {
  startKg: number;
  targetKg: number;
  today: string;
  deadline: string;
  limits: Criteria["goals"];
}): WeightGoalCheck {
  const { startKg, targetKg, today, deadline, limits } = input;
  const { weeks, changeKg, weeklyRatePct, weeklyRateKg } = weeklyPace(input);
  if (!(weeks >= 1)) {
    return { ok: false, error: "La fecha límite debe estar al menos a una semana vista.", weeklyRatePct: 0 };
  }
  const losing = targetKg < startKg;
  const range = losing ? limits.weeklyWeightLossPct : limits.weeklyWeightGainPct;
  const maxWeeklyRatePct = range.max;
  if (weeklyRatePct <= maxWeeklyRatePct) {
    if (weeklyRatePct === 0 || weeklyRatePct >= range.min) return { ok: true, weeklyRatePct, weeklyRateKg };
    const note =
      `Ritmo de ${weeklyRatePct.toFixed(2)} % del peso por semana, por debajo del ritmo mínimo recomendado ` +
      `(${range.min} %): es seguro, pero lento.`;
    return { ok: true, weeklyRatePct, weeklyRateKg, note };
  }

  const maxChangeKg = (startKg * maxWeeklyRatePct * weeks) / 100;
  const closestTargetKg = round1Toward(losing ? startKg - maxChangeKg : startKg + maxChangeKg, startKg);
  const weeksNeeded = (changeKg / startKg) * 100 / maxWeeklyRatePct;
  const earliestDeadline = addDays(today, Math.ceil(weeksNeeded * 7));
  return {
    ok: false,
    error:
      `Ritmo de ${losing ? "pérdida" : "ganancia"} de ${weeklyRatePct.toFixed(2)} % del peso por semana ` +
      `(${weeklyRateKg} kg); el máximo saludable es ${maxWeeklyRatePct} %. Para esa fecha, el objetivo más ` +
      `cercano posible es ${closestTargetKg} kg; para ese peso, la fecha más temprana es ${earliestDeadline}.`,
    weeklyRatePct,
    maxWeeklyRatePct,
    closestTargetKg,
    earliestDeadline,
  };
}

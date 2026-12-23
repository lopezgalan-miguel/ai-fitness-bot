import type { Exercise, SetEntry } from "./training.ts";

/**
 * Estimated maximum (Epley: load × (1 + reps / 30)) and what follows from it. It is an estimate: each
 * person and exercise differ, so it only gives a starting load and the progression corrects it.
 */

/** Longest set, reserve included, that says something about the maximum. */
const MAX_REPS_FOR_ESTIMATE = 12;
/** Only recent sets count, in days. */
export const ESTIMATE_DAYS = 56;

const oneDecimal = (value: number) => Math.round(value * 10) / 10;

/** The maximum a set suggests, or null if it has no load or is too long. A set without RIR counts as if none were left. */
export function estimateOneRepMax({ reps, loadKg, rir }: SetEntry): number | null {
  const toFailure = reps + (rir ?? 0);
  if (loadKg === null || toFailure > MAX_REPS_FOR_ESTIMATE) return null;
  return toFailure <= 1 ? loadKg : oneDecimal(loadKg * (1 + toFailure / 30));
}

/**
 * The best estimate among the sets. None for an exercise whose logged load is not all that is lifted
 * (a weighted pull-up, a band) or that is not lifted near the maximum (explosive, holds, flexibility).
 */
export function bestOneRepMax(exercise: Exercise, sets: readonly SetEntry[]): number | null {
  const { equipment, needs = [], measure, explosive, kind } = exercise;
  if (equipment === "bodyweight" || equipment === "band" || needs.includes("pull_up_bar") || needs.includes("parallel_bars")) return null;
  if (measure === "seconds" || explosive === true || kind !== undefined) return null;
  const estimates = sets.map(estimateOneRepMax).filter((value) => value !== null);
  return estimates.length === 0 ? null : Math.max(...estimates);
}

/** Down to a multiple of the step: a load that exists and never above the target. */
const roundDown = (kg: number, stepKg: number) => Number((Math.floor(kg / stepKg + 1e-9) * stepKg).toFixed(2));

export const loadForPct = (oneRepMaxKg: number, pct: number, stepKg: number) => roundDown((oneRepMaxKg * pct) / 100, stepKg);

export function loadForReps(oneRepMaxKg: number, reps: number, rir: number, stepKg: number): number {
  const toFailure = reps + rir;
  return roundDown(toFailure <= 1 ? oneRepMaxKg : oneRepMaxKg / (1 + toFailure / 30), stepKg);
}

/** The reps that come out at a percentage of the maximum, by the same formula. */
export const maxRepsAt = (pct: number) => Math.max(1, Math.floor(30 * (100 / pct - 1) + 1e-9));

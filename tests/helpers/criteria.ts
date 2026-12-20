import type { Criteria } from "../../src/domain/criteria.ts";

/** Fictitious criteria for tests; never the author's real values. Each default matches the old fixed value. */
export const TEST_CRITERIA: Criteria = {
  goals: {
    weeklyWeightLossPct: { min: 0.25, default: 0.5, max: 1 },
    weeklyWeightGainPct: { min: 0.1, default: 0.2, max: 0.25 },
  },
  bodyComposition: {
    obesityBmi: 30,
    overweightBmi: 25,
    minTargetBmi: 18.5,
    obesityBodyFatPct: { M: 25, F: 35 },
  },
  nutrition: {
    calorieDeficitPct: { min: 10, default: 20, max: 25 },
    calorieSurplusPct: { min: 5, default: 10, max: 15 },
    proteinGPerKg: { min: 1.6, default: 2, max: 2.4 },
    fatPctOfCalories: { min: 20, default: 25, max: 35 },
    maxDailyDeficitKcal: 500,
    minDailyKcal: { M: 1500, F: 1200 },
    kcalTolerancePct: 5,
    macroTolerancePct: 10,
  },
  training: {
    weeklySetsPerMuscleGroup: { min: 6, default: 12, max: 20 },
    progression: { upperBodyIncrementKg: 2.5, lowerBodyIncrementKg: 5, defaultRepRange: { min: 8, max: 12 } },
    routineDurationWeeks: { min: 6, default: 7, max: 8 },
    maxExerciseSwapsPerDay: 1,
  },
};

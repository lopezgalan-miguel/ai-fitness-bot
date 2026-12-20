import type { Criteria } from "../../src/domain/criteria.ts";

/** Fictitious criteria for tests; never the author's real values. */
export const TEST_CRITERIA: Criteria = {
  goals: { maxWeeklyWeightLossPct: 1, maxWeeklyWeightGainPct: 0.25 },
  nutrition: {
    deficitPct: 20,
    surplusPct: 10,
    proteinGPerKg: 2,
    fatPctOfKcal: 25,
    kcalTolerancePct: 5,
    macroTolerancePct: 10,
  },
};

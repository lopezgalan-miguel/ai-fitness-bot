// Numbers of the vision benchmark (SPEC, phase 5): how far each model's estimate of a weighed dish
// falls from the scale, in grams and in kcal. Pure functions; the run lives in src/bench-vision.ts.

/** One weighed dish as a model read it. Not read as a meal, it has no estimate to compare. */
export type DishOutcome =
  | {
      kind: "meal";
      realGrams: number;
      estimatedGrams: number;
      realKcal: number;
      estimatedKcal: number;
      /** Foods of the estimate the food lookup did not find: they count 0 kcal. */
      unresolvedItems: number;
    }
  | { kind: "label" | "other" };

/** Mean absolute error, mean absolute percentage error and mean signed error (positive: overestimates). */
export type ErrorStats = { meanAbsError: number; meanAbsPercent: number; bias: number };

export type VisionBenchSummary = {
  dishes: number;
  readAsMeal: number;
  unresolvedItems: number;
  grams: ErrorStats | null;
  kcal: ErrorStats | null;
};

const round1 = (value: number) => Math.round(value * 10) / 10;
const mean = (values: number[]) => values.reduce((sum, v) => sum + v, 0) / values.length;

function errorStats(pairs: { real: number; estimated: number }[]): ErrorStats {
  const errors = pairs.map(({ real, estimated }) => estimated - real);
  return {
    meanAbsError: round1(mean(errors.map(Math.abs))),
    meanAbsPercent: round1(mean(pairs.map(({ real, estimated }) => (Math.abs(estimated - real) / real) * 100))),
    bias: round1(mean(errors)),
  };
}

export function summarizeVisionBench(outcomes: DishOutcome[]): VisionBenchSummary {
  const meals = outcomes.filter((o): o is Extract<DishOutcome, { kind: "meal" }> => o.kind === "meal");
  return {
    dishes: outcomes.length,
    readAsMeal: meals.length,
    unresolvedItems: meals.reduce((sum, m) => sum + m.unresolvedItems, 0),
    grams: meals.length === 0 ? null : errorStats(meals.map((m) => ({ real: m.realGrams, estimated: m.estimatedGrams }))),
    kcal: meals.length === 0 ? null : errorStats(meals.map((m) => ({ real: m.realKcal, estimated: m.estimatedKcal }))),
  };
}

/** A weighed food, or a food of the estimate with its kcal per 100 g from the food lookup (null: not found). */
type Portion = { grams: number; kcalPer100g: number };

/** A dish read as a meal: total grams and kcal of the scale and of the model's estimate. */
export function dishOutcome(real: Portion[], estimated: { grams: number; kcalPer100g: number | null }[]): DishOutcome {
  const kcal = (portions: Portion[]) => round1(portions.reduce((sum, p) => sum + (p.kcalPer100g * p.grams) / 100, 0));
  const grams = (portions: { grams: number }[]) => round1(portions.reduce((sum, p) => sum + p.grams, 0));
  const found = estimated.filter((p): p is Portion => p.kcalPer100g !== null);
  return {
    kind: "meal",
    realGrams: grams(real),
    estimatedGrams: grams(estimated),
    realKcal: kcal(real),
    estimatedKcal: kcal(found),
    unresolvedItems: estimated.length - found.length,
  };
}

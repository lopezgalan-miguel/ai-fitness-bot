import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const pct = (max: number) => z.number().positive().max(max);

/**
 * A healthy range: nothing outside [min, max] is ever used, whatever anyone asks. `default` is the
 * value for the average case, used when the dietitian has no reason to move away from it.
 */
const range = (max: number, value: z.ZodNumber = pct(max)) =>
  z
    .object({ min: value, default: value, max: value })
    .strict()
    .refine((r) => r.min <= r.default && r.default <= r.max, "El valor por defecto debe estar entre el mínimo y el máximo");

export type Range = { min: number; default: number; max: number };

const bySex = (schema: z.ZodNumber) => z.object({ M: schema, F: schema }).strict();

const reps = z.number().int().min(1).max(50);

/**
 * The author's numeric criteria (config/criteria.json). Keys starting with `_` are notes in the
 * template and are ignored.
 */
export const criteriaSchema = z.object({
  goals: z.object({
    /** Weight lost per week, in % of body weight. A SMART goal faster than the maximum is rejected. */
    weeklyWeightLossPct: range(5),
    /** Weight gained per week, in % of body weight. */
    weeklyWeightGainPct: range(5),
  }),
  /** Body composition thresholds: BMI alone cannot tell muscle from fat, so body fat decides when known. */
  bodyComposition: z.object({
    /** BMI from which, without a body fat measurement, the weight counts as obesity. */
    obesityBmi: z.number().min(20).max(40),
    /** BMI from which a weight gain goal needs a healthy body fat measurement. */
    overweightBmi: z.number().min(18).max(35),
    /** No weight goal may have a lower BMI. */
    minTargetBmi: z.number().min(15).max(22),
    /** Body fat, in %, from which the weight counts as obesity, by sex. */
    obesityBodyFatPct: bySex(z.number().positive().max(60)),
  }),
  nutrition: z.object({
    /** Calories below the TDEE in a deficit phase, in %. */
    calorieDeficitPct: range(50),
    /** Calories above the TDEE in a surplus phase, in %. */
    calorieSurplusPct: range(50),
    /** Daily protein, in grams per kg of body weight. */
    proteinGPerKg: range(5),
    /** Share of the calorie target that comes from fat, in %; carbohydrates take the rest. */
    fatPctOfCalories: range(80),
    /** The deepest deficit allowed, in kcal below the TDEE, whatever the % says. */
    maxDailyDeficitKcal: z.number().positive().max(1500),
    /** No diet goes below this many kcal a day for an adult, by sex. */
    minDailyKcal: bySex(z.number().positive().max(3000)),
    /** How far a plan day may stray from the calorie target, in %. */
    kcalTolerancePct: pct(50),
    /** How far a plan day may stray from each macronutrient target, in %. */
    macroTolerancePct: pct(100),
  }),
  /**
   * Optional: a criteria.json written before the trainer arrived still loads, so nutrition keeps
   * working (and out-of-range diets keep being retired). Without it the trainer saves no routine.
   */
  training: z
    .object({
      /** Weekly sets per muscle group, counting only each exercise's main group. Above max a routine is rejected. */
      weeklySetsPerMuscleGroup: range(60),
      /** Double progression: the load goes up once every set reaches the top of the rep range. */
      progression: z.object({
        /** Load added to an upper body exercise, in kg. */
        upperBodyIncrementKg: z.number().positive().max(20),
        /** Load added to a lower body exercise (glutes, quads, hamstrings, calves), in kg. */
        lowerBodyIncrementKg: z.number().positive().max(40),
        /** Optional: load added to a dumbbell exercise, per dumbbell, in kg (the step of the dumbbell rack). */
        dumbbellIncrementKg: z.number().positive().max(10).optional(),
        /** Rep range for an exercise that is not in the active routine. */
        defaultRepRange: z
          .object({ min: reps, max: reps })
          .strict()
          .refine((r) => r.min <= r.max, "El mínimo de repeticiones no puede superar el máximo"),
      }),
      /**
       * How long a routine lasts, in whole weeks: the usual average of a routine, configurable. The
       * trainer picks each routine's length inside it (default when it has no reason to move); before
       * the minimum, a new routine is only accepted as a small variation of the active one.
       */
      routineDurationWeeks: range(52, z.number().int().min(1).max(52)),
      /** In a small variation, the most exercises a day that may change (dropped or added). */
      maxExerciseSwapsPerDay: z.number().int().min(0).max(10),
    })
    .optional(),
});

export type Criteria = z.infer<typeof criteriaSchema>;

/** null when `value` is inside the range (limits included); otherwise the reason, in Spanish. */
export function checkInRange(label: string, value: number, { min, max }: Range, unit: string): string | null {
  if (value >= min && value <= max) return null;
  return `${label}: ${value} ${unit} está fuera del rango saludable (${min}–${max} ${unit}).`;
}

export type CriteriaLoad =
  | { ok: true; criteria: Criteria }
  | { ok: false; reason: "missing" | "invalid"; detail: string };

export function loadCriteria(path: string): CriteriaLoad {
  if (!existsSync(path)) return { ok: false, reason: "missing", detail: `No existe ${path}` };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, reason: "invalid", detail: `JSON no válido: ${(error as Error).message}` };
  }
  const parsed = criteriaSchema.safeParse(raw);
  if (!parsed.success) {
    const fields = parsed.error.issues.map((issue) => issue.path.join("."));
    return { ok: false, reason: "invalid", detail: `Valores ausentes o no válidos: ${fields.join(", ")}` };
  }
  return { ok: true, criteria: parsed.data };
}

import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const weeklyPct = z.number().positive().max(5);
const pct = (max: number) => z.number().positive().max(max);

/**
 * The author's numeric criteria (config/criteria.json). The trainer's coefficients join in
 * phase 3. Keys starting with `_` are notes in the template and are ignored.
 */
export const criteriaSchema = z.object({
  goals: z.object({
    maxWeeklyWeightLossPct: weeklyPct,
    maxWeeklyWeightGainPct: weeklyPct,
  }),
  nutrition: z.object({
    /** Calories below the TDEE in a deficit phase, in %. */
    deficitPct: pct(50),
    /** Calories above the TDEE in a surplus phase, in %. */
    surplusPct: pct(50),
    proteinGPerKg: z.number().positive().max(5),
    /** Share of the calorie target that comes from fat, in %; carbohydrates take the rest. */
    fatPctOfKcal: pct(80),
    /** How far a plan day may stray from the calorie target, in %. */
    kcalTolerancePct: pct(50),
    /** How far a plan day may stray from each macronutrient target, in %. */
    macroTolerancePct: pct(100),
  }),
});

export type Criteria = z.infer<typeof criteriaSchema>;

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

import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";

const weeklyPct = z.number().positive().max(5);

/**
 * The author's numeric criteria (config/criteria.json). Only the goal limits exist so far;
 * the dietitian's and trainer's coefficients join in their phases. Keys starting with `_`
 * are notes in the template and are ignored.
 */
export const criteriaSchema = z.object({
  goals: z.object({
    maxWeeklyWeightLossPct: weeklyPct,
    maxWeeklyWeightGainPct: weeklyPct,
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

import { calcBMR, calcTDEE, type BMRFormula } from "corparex-formulas";
import type { Criteria } from "./criteria.ts";
import type { PhaseEnergy } from "./goal-phases.ts";
import type { Profile } from "./profile.ts";

/** Atwater factors: kcal per gram. */
export const KCAL_PER_G = { protein: 4, carbs: 4, fat: 9 } as const;

/** Whole years between a birth date and a day, both AAAA-MM-DD. */
export function ageOn(birthDate: string, today: string): number {
  const [by, bm, bd] = birthDate.split("-").map(Number) as [number, number, number];
  const [ty, tm, td] = today.split("-").map(Number) as [number, number, number];
  const hadBirthday = tm > bm || (tm === bm && td >= bd);
  return ty - by - (hadBirthday ? 0 : 1);
}

export type Requirements = {
  age: number;
  bmr: number;
  bmrFormula: BMRFormula;
  activityFactor: number;
  tdee: number;
  targetKcal: number;
  proteinG: number;
  fatG: number;
  carbsG: number;
};

const REQUIRED = ["sex", "birthDate", "heightCm", "weightKg", "activityLevel"] as const;

/**
 * Daily energy and macronutrient targets for the active phase. BMR and TDEE come from
 * corparex-formulas, so they match Corparex; every coefficient comes from the author's
 * criteria. Protein is per kg of body weight, fat a share of the calories, carbohydrates the rest.
 */
export function calculateRequirements(input: {
  profile: Profile;
  energy: PhaseEnergy | undefined;
  criteria: Criteria["nutrition"];
  today: string;
}): ({ ok: true } & Requirements) | { ok: false; error: string } {
  const { profile, energy, criteria, today } = input;
  const missing = REQUIRED.filter((field) => profile[field] === undefined);
  if (missing.length > 0) return { ok: false, error: `Faltan datos del perfil: ${missing.join(", ")}.` };
  if (energy === undefined) {
    return {
      ok: false,
      error: "Falta el tipo de la fase activa (déficit, mantenimiento o superávit): el manager debe acordarlo con el usuario.",
    };
  }
  const { sex, birthDate, heightCm, weightKg, activityLevel } = profile as Required<Pick<Profile, (typeof REQUIRED)[number]>>;

  const age = ageOn(birthDate, today);
  const bmr = calcBMR({ sex, age, weight: weightKg, heightCm });
  const tdee = calcTDEE(bmr.value, activityLevel);
  const adjustment =
    energy === "deficit" ? 1 - criteria.deficitPct / 100 : energy === "surplus" ? 1 + criteria.surplusPct / 100 : 1;
  const targetKcal = tdee.value * adjustment;

  const proteinG = criteria.proteinGPerKg * weightKg;
  const fatKcal = (targetKcal * criteria.fatPctOfKcal) / 100;
  const carbsKcal = targetKcal - proteinG * KCAL_PER_G.protein - fatKcal;
  if (carbsKcal < 0) {
    return {
      ok: false,
      error: "Con estos criterios la proteína y la grasa superan las calorías objetivo y no quedan hidratos.",
    };
  }
  return {
    ok: true,
    age,
    bmr: Math.round(bmr.value),
    bmrFormula: bmr.formula,
    activityFactor: tdee.factor,
    tdee: Math.round(tdee.value),
    targetKcal: Math.round(targetKcal),
    proteinG: Math.round(proteinG),
    fatG: Math.round(fatKcal / KCAL_PER_G.fat),
    carbsG: Math.round(carbsKcal / KCAL_PER_G.carbs),
  };
}

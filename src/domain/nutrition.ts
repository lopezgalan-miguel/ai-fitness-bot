import { calcBMR, calcTDEE, type BMRFormula } from "corparex-formulas";
import { checkInRange, type Criteria } from "./criteria.ts";
import type { PhaseEnergy } from "./goal-phases.ts";
import { ADULT_AGE, isAdultOn, type Profile } from "./profile.ts";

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
  /** The weight protein was calculated on, and why that one. */
  proteinReferenceKg: number;
  proteinBasis: string;
  /** The values used, each inside its healthy range. `energyPct` is null in maintenance. */
  settings: NutritionSettings;
};

/**
 * null when a deficit target keeps to both limits: at most `maxKcal` off the TDEE and never under
 * `minKcal`, the adult minimum. Otherwise the reason, with the deepest deficit in % that this TDEE
 * allows (rounded down, so it always fits).
 */
export function checkDailyDeficit(tdee: number, targetKcal: number, maxKcal: number, minKcal: number): string | null {
  const deficit = tdee - targetKcal;
  if (deficit <= maxKcal && targetKcal >= minKcal) return null;
  if (tdee <= minKcal) {
    return (
      `Con un gasto diario de ${Math.round(tdee)} kcal no cabe ningún déficit sin bajar del mínimo para adultos de ` +
      `${minKcal} kcal: la fase debería ser de mantenimiento.`
    );
  }
  const deepestPct = Math.floor((Math.min(maxKcal, tdee - minKcal) / tdee) * 1000) / 10;
  const why =
    targetKcal < minKcal
      ? `Objetivo de ${Math.round(targetKcal)} kcal al día: por debajo del mínimo para adultos de ${minKcal} kcal.`
      : `Déficit de ${Math.round(deficit)} kcal al día: supera el máximo saludable de ${maxKcal} kcal.`;
  return `${why} Con este gasto diario (${Math.round(tdee)} kcal), el déficit puede ser como mucho del ${deepestPct} %.`;
}

/**
 * The weight protein is calculated on. With obesity, the real weight overstates the need, so it is
 * capped at the weight of the obesity BMI. Body fat, when the user has a measurement, decides whether
 * there is obesity: a high BMI can be muscle.
 */
export function proteinReference(
  profile: { sex: "M" | "F"; heightCm: number; weightKg: number; bodyFatPct?: number },
  body: Criteria["bodyComposition"],
): { kg: number; basis: string } {
  const { sex, heightCm, weightKg, bodyFatPct } = profile;
  const heightM = heightCm / 100;
  const atObesityBmi = body.obesityBmi * heightM * heightM;
  const byFat = bodyFatPct !== undefined;
  const obese = byFat ? bodyFatPct >= body.obesityBodyFatPct[sex] : weightKg / (heightM * heightM) >= body.obesityBmi;
  if (!obese || weightKg <= atObesityBmi) return { kg: weightKg, basis: "peso real" };
  return { kg: atObesityBmi, basis: `peso con IMC ${body.obesityBmi} (obesidad por ${byFat ? "% de grasa" : "IMC"})` };
}

/** What the dietitian chooses for one user, inside the healthy ranges. */
export type NutritionSettings = { energyPct: number | null; proteinGPerKg: number; fatPctOfCalories: number };

/** The dietitian's choice; anything left out takes the range's default. */
export type NutritionChoice = { energyPct?: number; proteinGPerKg?: number; fatPctOfCalories?: number };

/**
 * Resolves the values for one user and checks each against its healthy range. Nothing outside a
 * range is ever used: the caller gets the reasons instead of numbers.
 */
export function resolveSettings(
  energy: PhaseEnergy,
  criteria: Criteria["nutrition"],
  choice: NutritionChoice = {},
): { ok: true; settings: NutritionSettings } | { ok: false; error: string } {
  if (energy === "maintenance" && choice.energyPct !== undefined) {
    return { ok: false, error: "La fase es de mantenimiento: no lleva déficit ni superávit." };
  }
  const energyRange = energy === "deficit" ? criteria.calorieDeficitPct : criteria.calorieSurplusPct;
  const settings: NutritionSettings = {
    energyPct: energy === "maintenance" ? null : (choice.energyPct ?? energyRange.default),
    proteinGPerKg: choice.proteinGPerKg ?? criteria.proteinGPerKg.default,
    fatPctOfCalories: choice.fatPctOfCalories ?? criteria.fatPctOfCalories.default,
  };
  const problems = [
    settings.energyPct === null
      ? null
      : checkInRange(energy === "deficit" ? "Déficit calórico" : "Superávit calórico", settings.energyPct, energyRange, "%"),
    checkInRange("Proteína", settings.proteinGPerKg, criteria.proteinGPerKg, "g/kg"),
    checkInRange("Grasa", settings.fatPctOfCalories, criteria.fatPctOfCalories, "%"),
  ].filter((problem) => problem !== null);
  return problems.length === 0 ? { ok: true, settings } : { ok: false, error: problems.join(" ") };
}

const REQUIRED = ["sex", "birthDate", "heightCm", "weightKg", "activityLevel"] as const;

/**
 * Daily energy and macronutrient targets for the active phase. BMR and TDEE come from
 * corparex-formulas, so they match Corparex; every coefficient comes from the author's
 * criteria: the dietitian's choice inside the healthy ranges, or each range's default. Protein is per kg
 * of the reference weight (see `proteinReference`), fat a share of the calories, carbohydrates the rest.
 * Adults only; a deficit keeps to the maximum in kcal and to the adult minimum.
 */
export function calculateRequirements(input: {
  profile: Profile;
  energy: PhaseEnergy | undefined;
  criteria: Criteria;
  /** The dietitian's choice for this user; defaults where absent. */
  settings?: NutritionChoice;
  today: string;
}): ({ ok: true } & Requirements) | { ok: false; error: string } {
  const { profile, energy, criteria, today } = input;
  const missing = REQUIRED.filter((field) => profile[field] === undefined);
  if (missing.length > 0) return { ok: false, error: `Faltan datos del perfil: ${missing.join(", ")}.` };
  if (energy === undefined) {
    return {
      ok: false,
      error: "Falta el tipo de la fase activa (déficit, mantenimiento o superávit): hay que acordarlo en el chat principal, con el manager.",
    };
  }
  const resolved = resolveSettings(energy, criteria.nutrition, input.settings);
  if (!resolved.ok) return resolved;
  const { settings } = resolved;
  const { sex, birthDate, heightCm, weightKg, activityLevel } = profile as Required<Pick<Profile, (typeof REQUIRED)[number]>>;
  if (!isAdultOn(birthDate, today)) {
    return { ok: false, error: `El bot es solo para adultos: hacen falta ${ADULT_AGE} años o más. No hay dieta para menores.` };
  }

  const age = ageOn(birthDate, today);
  const bmr = calcBMR({ sex, age, weight: weightKg, heightCm });
  const tdee = calcTDEE(bmr.value, activityLevel);
  const pct = settings.energyPct ?? 0;
  const adjustment = energy === "deficit" ? 1 - pct / 100 : energy === "surplus" ? 1 + pct / 100 : 1;
  const targetKcal = tdee.value * adjustment;
  const { maxDailyDeficitKcal, minDailyKcal } = criteria.nutrition;
  const tooDeep = energy === "deficit" ? checkDailyDeficit(tdee.value, targetKcal, maxDailyDeficitKcal, minDailyKcal[sex]) : null;
  if (tooDeep !== null) return { ok: false, error: tooDeep };

  const reference = proteinReference({ sex, heightCm, weightKg, bodyFatPct: profile.bodyFatPct }, criteria.bodyComposition);
  const proteinG = settings.proteinGPerKg * reference.kg;
  const fatKcal = (targetKcal * settings.fatPctOfCalories) / 100;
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
    proteinReferenceKg: Math.round(reference.kg * 10) / 10,
    proteinBasis: reference.basis,
    settings,
  };
}

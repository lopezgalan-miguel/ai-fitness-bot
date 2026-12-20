import { calcBMR, calcTDEE, type BMRFormula } from "corparex-formulas";
import { checkInRange, type Criteria } from "./criteria.ts";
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
  /** The values used, each inside its healthy range. `energyPct` is null in maintenance. */
  settings: NutritionSettings;
};

/**
 * null when the target takes at most `maxKcal` off the TDEE; otherwise the reason, with the deepest
 * deficit in % that this TDEE allows (rounded down, so it always fits).
 */
export function checkDailyDeficit(tdee: number, targetKcal: number, maxKcal: number): string | null {
  const deficit = tdee - targetKcal;
  if (deficit <= maxKcal) return null;
  const deepestPct = Math.floor((maxKcal / tdee) * 1000) / 10;
  return (
    `Déficit de ${Math.round(deficit)} kcal al día: supera el máximo saludable de ${maxKcal} kcal. ` +
    `Con este gasto diario (${Math.round(tdee)} kcal), el déficit puede ser como mucho del ${deepestPct} %.`
  );
}

/** What the dietitian chooses for one user, inside the author's ranges. */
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
 * criteria: the dietitian's choice inside the author's ranges, or each range's default. Protein is per kg
 * of body weight, fat a share of the calories, carbohydrates the rest.
 */
export function calculateRequirements(input: {
  profile: Profile;
  energy: PhaseEnergy | undefined;
  criteria: Criteria["nutrition"];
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
      error: "Falta el tipo de la fase activa (déficit, mantenimiento o superávit): el manager debe acordarlo con el usuario.",
    };
  }
  const resolved = resolveSettings(energy, criteria, input.settings);
  if (!resolved.ok) return resolved;
  const { settings } = resolved;
  const { sex, birthDate, heightCm, weightKg, activityLevel } = profile as Required<Pick<Profile, (typeof REQUIRED)[number]>>;

  const age = ageOn(birthDate, today);
  const bmr = calcBMR({ sex, age, weight: weightKg, heightCm });
  const tdee = calcTDEE(bmr.value, activityLevel);
  const pct = settings.energyPct ?? 0;
  const adjustment = energy === "deficit" ? 1 - pct / 100 : energy === "surplus" ? 1 + pct / 100 : 1;
  const targetKcal = tdee.value * adjustment;
  const tooDeep = energy === "deficit" ? checkDailyDeficit(tdee.value, targetKcal, criteria.maxDailyDeficitKcal) : null;
  if (tooDeep !== null) return { ok: false, error: tooDeep };

  const proteinG = settings.proteinGPerKg * weightKg;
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
    settings,
  };
}

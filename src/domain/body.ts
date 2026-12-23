import { calcBMI, calcBMR, calcTDEE, type ActivityLevel, type BMRFormula, type Sex } from "corparex-formulas";
import { z } from "zod";
import { ageOn } from "./nutrition.ts";
import type { Profile } from "./profile.ts";
import { shiftDate } from "./schedule.ts";

/** What the user measures on one day. */
export const measurementSchema = z
  .object({
    weightKg: z.number().min(30).max(300).optional(),
    waistCm: z.number().min(40).max(220).optional(),
    hipCm: z.number().min(50).max(220).optional(),
    /** Body fat in %, only from a measurement of the user's own (bioimpedance or other). */
    bodyFatPct: z.number().min(3).max(70).optional(),
  })
  .strict()
  .refine((measures) => Object.values(measures).some((value) => value !== undefined), "Falta al menos una medida");
export type Measures = z.infer<typeof measurementSchema>;

export type Tone = "good" | "warning" | "bad" | "info";
type Labelled = { value: number; label: string; tone: Tone };

export type BodyInput = {
  sex: Sex;
  age: number;
  heightCm: number;
  weightKg: number;
  activityLevel?: ActivityLevel;
  waistCm?: number;
  hipCm?: number;
  bodyFatPct?: number;
};

export type BodyMetrics = {
  bmi: Labelled;
  bmr: { kcal: number; formula: BMRFormula };
  tdee: { kcal: number; factor: number } | null;
  /** `badge` only for a measurement: the estimate runs so high that it would call almost everyone's fat high. */
  fat: { pct: number; kg: number; measured: boolean; badge: { label: string; tone: Tone; min: number; max: number } | null } | null;
  lean: { pct: number; kg: number } | null;
  waistHip: (Labelled & { threshold: number }) | null;
  waistHeight: Labelled | null;
};

const round = (value: number, decimals: number) => Math.round(value * 10 ** decimals) / 10 ** decimals;

/** Healthy body fat, in %, by sex and age (Gallagher et al., 2000). `max` is already out of the range. */
export function healthyFatRange(sex: Sex, age: number): { min: number; max: number } {
  const [young, middle, older] = sex === "M" ? [[8, 20], [11, 22], [13, 25]] : [[21, 33], [23, 34], [24, 36]];
  const [min, max] = (age < 40 ? young : age < 60 ? middle : older) as [number, number];
  return { min, max };
}

/** Body fat, in %, from the BMI and the waist (Palafolls formula). null if no body can have it. */
export function estimateFatPct(bmi: number, waistCm: number, sex: Sex): number | null {
  const pct = round((bmi / waistCm) * 10 + bmi + (sex === "M" ? 0 : 10), 1);
  return pct < 3 || pct > 70 ? null : pct;
}

function classifyFat(pct: number, { min, max }: { min: number; max: number }): { label: string; tone: Tone } {
  if (pct < min) return { label: "Baja", tone: "info" };
  if (pct < max) return { label: "Saludable", tone: "good" };
  return { label: "Alta", tone: "warning" };
}

function classifyBmi(bmi: number): { label: string; tone: Tone } {
  if (bmi < 18.5) return { label: "Bajo peso", tone: "info" };
  if (bmi < 25) return { label: "Normal", tone: "good" };
  if (bmi < 30) return { label: "Sobrepeso", tone: "warning" };
  return { label: "Obesidad", tone: "bad" };
}

/** Waist to height, with the bands of NICE. */
function classifyWaistHeight(ratio: number): { label: string; tone: Tone } {
  if (ratio < 0.5) return { label: "Saludable", tone: "good" };
  if (ratio < 0.6) return { label: "Riesgo aumentado", tone: "warning" };
  return { label: "Riesgo alto", tone: "bad" };
}

/**
 * Everything the body report says, as in Corparex. Lean mass is the weight minus the fat, so both
 * always add up to the weight. Each value is classified as it is shown.
 */
export function bodyMetrics(input: BodyInput): BodyMetrics {
  const { sex, age, heightCm, weightKg, waistCm, hipCm, activityLevel } = input;
  const exactBmi = calcBMI(weightKg, heightCm);
  const bmi = round(exactBmi, 1);
  const bmr = calcBMR({ sex, age, weight: weightKg, heightCm });
  const tdee = activityLevel === undefined ? null : calcTDEE(bmr.value, activityLevel);
  const measured = input.bodyFatPct !== undefined;
  const fatPct = input.bodyFatPct ?? (waistCm === undefined ? null : estimateFatPct(exactBmi, waistCm, sex));
  const range = healthyFatRange(sex, age);
  const threshold = sex === "M" ? 0.9 : 0.85;
  const waistHip = waistCm === undefined || hipCm === undefined ? null : round(waistCm / hipCm, 2);
  const waistHeight = waistCm === undefined ? null : round(waistCm / heightCm, 2);
  return {
    bmi: { value: bmi, ...classifyBmi(bmi) },
    bmr: { kcal: Math.round(bmr.value), formula: bmr.formula },
    tdee: tdee === null ? null : { kcal: Math.round(tdee.value), factor: tdee.factor },
    fat:
      fatPct === null
        ? null
        : {
            pct: round(fatPct, 1),
            kg: round((fatPct / 100) * weightKg, 1),
            measured,
            badge: measured ? { ...classifyFat(fatPct, range), ...range } : null,
          },
    lean: fatPct === null ? null : { pct: round(100 - fatPct, 1), kg: round((1 - fatPct / 100) * weightKg, 1) },
    waistHip:
      waistHip === null
        ? null
        : {
            value: waistHip,
            threshold,
            ...(waistHip < threshold ? { label: "Saludable", tone: "good" as const } : { label: "Riesgo aumentado", tone: "warning" as const }),
          },
    waistHeight: waistHeight === null ? null : { value: waistHeight, ...classifyWaistHeight(waistHeight) },
  };
}

const REPORT_FIELDS = ["sex", "birthDate", "heightCm", "weightKg"] as const;
type ReportField = (typeof REPORT_FIELDS)[number];

/** What the profile lacks for a body report. */
export const missingForReport = (profile: Profile | null): ReportField[] => REPORT_FIELDS.filter((field) => profile?.[field] === undefined);

/** Days a weight, a waist or a hip still describes the body of today. */
export const MEASURE_DAYS = 14;
/** The same for a fat measurement: it changes slowly and is not taken every week. */
const FAT_DAYS = 60;
type Dated = { date: string } & Measures;

/**
 * The body of today: the weight of the profile, which is always the latest one, with the latest waist, hip
 * and measured fat if they are recent. null while the profile lacks something.
 */
export function currentBody(profile: Profile | null, measurements: Dated[], today: string) {
  const { sex, birthDate, heightCm, weightKg, activityLevel } = profile ?? {};
  if (sex === undefined || birthDate === undefined || heightCm === undefined || weightKg === undefined) return null;
  const latest = (key: keyof Measures, days: number) => {
    const found = measurements.findLast((m) => m[key] !== undefined);
    return found === undefined || found.date < shiftDate(today, -days) ? null : { date: found.date, value: found[key]! };
  };
  const [waist, hip, fat] = [latest("waistCm", MEASURE_DAYS), latest("hipCm", MEASURE_DAYS), latest("bodyFatPct", FAT_DAYS)];
  const weighed = measurements.findLast((m) => m.weightKg !== undefined);
  /** null: a weight of the profile from before weights had a date. */
  const weightDate = weighed?.weightKg === weightKg ? weighed.date : null;
  const age = ageOn(birthDate, today);
  const metrics = bodyMetrics({
    sex, age, heightCm, weightKg,
    ...(activityLevel === undefined ? {} : { activityLevel }),
    ...(waist === null ? {} : { waistCm: waist.value }),
    ...(hip === null ? {} : { hipCm: hip.value }),
    ...(fat === null ? {} : { bodyFatPct: fat.value }),
  });
  return { sex, age, heightCm, weightKg, weightDate, weightIsOld: weightDate !== null && weightDate < shiftDate(today, -MEASURE_DAYS), waist, hip, fat, metrics };
}
export type CurrentBody = NonNullable<ReturnType<typeof currentBody>>;

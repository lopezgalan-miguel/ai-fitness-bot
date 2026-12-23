import { z } from "zod";
import { existingIsoDate } from "./dates.ts";

/** Same keys as Corparex (`src/types/activity.ts`), so both apply the same factors. */
export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "intense", "veryIntense"] as const;
/** Same values as Corparex (`src/types/sex.ts`). */
export const SEXES = ["M", "F"] as const;
export const EXPERIENCE_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export type ExperienceLevel = (typeof EXPERIENCE_LEVELS)[number];
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type Weekday = (typeof WEEKDAYS)[number];

/** The bot is only for adults: no profile, no plan, for anyone younger. */
export const ADULT_AGE = 18;

/** True once the person born on `birthDate` has turned `ADULT_AGE` on `today` (both AAAA-MM-DD). */
export function isAdultOn(birthDate: string, today: string): boolean {
  const adultFrom = `${Number(birthDate.slice(0, 4)) + ADULT_AGE}${birthDate.slice(4)}`;
  return adultFrom <= today;
}

const birthDate = existingIsoDate
  .refine((value) => value >= "1900-01-01", "Fecha anterior a 1900")
  .refine((value) => new Date(`${value}T00:00:00Z`).getTime() <= Date.now(), "Fecha futura")
  .refine(
    (value) => isAdultOn(value, new Date().toISOString().slice(0, 10)),
    `El bot es solo para adultos: hacen falta ${ADULT_AGE} años o más`,
  );

const textList = z.array(z.string().trim().min(1).max(200)).max(50);

/** The user's profile. Every field is optional so the interview can save as it goes. */
export const profileSchema = z
  .object({
    goal: z.string().trim().min(1).max(500),
    sex: z.enum(SEXES),
    birthDate,
    heightCm: z.number().min(100).max(250),
    weightKg: z.number().min(30).max(300),
    /** Body fat in %, from the user's own measurement (bioimpedance or other). Optional. */
    bodyFatPct: z.number().min(3).max(70),
    activityLevel: z.enum(ACTIVITY_LEVELS),
    experience: z.enum(EXPERIENCE_LEVELS),
    trainingDays: z.array(z.enum(WEEKDAYS)).max(7),
    equipment: textList,
    foodPreferences: textList,
    foodExclusions: textList,
    schedule: z.string().trim().min(1).max(500),
    /** Weekly food budget in euros; the dietitian plans and builds the shopping list within it. */
    weeklyFoodBudgetEur: z.number().min(0).max(1000),
    /** Whether the user has followed a diet before: the dietitian weighs it for adherence. */
    hasDietedBefore: z.boolean(),
    /** Other lasting facts that matter for the diet or the training and fit no other field. */
    otherNotes: z.string().trim().min(1).max(1000),
  })
  .partial()
  .strict();

export type Profile = z.infer<typeof profileSchema>;

/** Fields the initial interview must cover; `schedule` is optional. */
export const INTERVIEW_FIELDS = [
  "goal",
  "sex",
  "birthDate",
  "heightCm",
  "weightKg",
  "activityLevel",
  "experience",
  "trainingDays",
  "equipment",
  "foodPreferences",
  "foodExclusions",
  "weeklyFoodBudgetEur",
  "hasDietedBefore",
] as const satisfies readonly (keyof Profile)[];

/** Applies a partial update: given fields replace the old ones whole, lists included. */
export function mergeProfile(current: Profile | null, patch: Profile): Profile {
  return { ...current, ...patch };
}

export function missingProfileFields(profile: Profile | null): string[] {
  return INTERVIEW_FIELDS.filter((field) => profile?.[field] === undefined);
}

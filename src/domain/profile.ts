import { z } from "zod";
import { existingIsoDate } from "./dates.ts";

/** Same keys as Corparex (`src/types/activity.ts`), so both apply the same factors. */
export const ACTIVITY_LEVELS = ["sedentary", "light", "moderate", "intense", "veryIntense"] as const;
/** Same values as Corparex (`src/types/sex.ts`). */
export const SEXES = ["M", "F"] as const;
export const EXPERIENCE_LEVELS = ["beginner", "intermediate", "advanced"] as const;
export const WEEKDAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;

const isoDate = existingIsoDate
  .refine((value) => value >= "1900-01-01", "Fecha anterior a 1900")
  .refine((value) => new Date(`${value}T00:00:00Z`).getTime() <= Date.now(), "Fecha futura");

const textList = z.array(z.string().trim().min(1).max(200)).max(50);

/** The user's profile. Every field is optional so the interview can save as it goes. */
export const profileSchema = z
  .object({
    goal: z.string().trim().min(1).max(500),
    sex: z.enum(SEXES),
    birthDate: isoDate,
    heightCm: z.number().min(100).max(250),
    weightKg: z.number().min(30).max(300),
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

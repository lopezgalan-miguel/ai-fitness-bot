import { localIsoDate } from "../../domain/dates.ts";
import type { Totals } from "../../domain/diet.ts";
import { dayProgress, MEAL_TYPE_NAME, mealLabel } from "../../domain/meals.ts";
import type { MealsRepo } from "../../storage/repos/meals-repo.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { StoredDietPlan } from "./tools/index.ts";

export type TodayMealsDeps = { meals: MealsRepo; plans: PlansRepo; timezone: string; now: Date };

const kcal = (value: number) => `${Math.round(value)} kcal`;

/** "2162 kcal, 122 g de proteínas, 283 g de hidratos y 60 g de grasas", with only the given keys. */
function amounts(totals: Totals, keys: readonly (keyof Totals)[] = ["kcal", "proteinG", "carbsG", "fatG"]): string {
  const label: Record<keyof Totals, (v: number) => string> = {
    kcal,
    proteinG: (v) => `${Math.round(v)} g de proteínas`,
    carbsG: (v) => `${Math.round(v)} g de hidratos`,
    fatG: (v) => `${Math.round(v)} g de grasas`,
  };
  const parts = keys.map((key) => label[key](totals[key]));
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`;
}

/**
 * What is left to the target and what already goes over it, each with the keys it applies to. From
 * the rounded figures shown, so that the total and what is left add up to the target on screen.
 */
function remainderLines(eaten: Totals, target: Totals): string[] {
  const keys = ["kcal", "proteinG", "carbsG", "fatG"] as const;
  const remaining = Object.fromEntries(keys.map((key) => [key, Math.round(target[key]) - Math.round(eaten[key])])) as Totals;
  const left = keys.filter((key) => remaining[key] > 0);
  const over = keys.filter((key) => remaining[key] < 0);
  const lines: string[] = [];
  if (left.length > 0) lines.push(`Te quedan ${amounts(remaining, left)}.`);
  if (over.length > 0) {
    const excess = { kcal: -remaining.kcal, proteinG: -remaining.proteinG, carbsG: -remaining.carbsG, fatG: -remaining.fatG };
    lines.push(`Vas por encima del objetivo: ${amounts(excess, over)}.`);
  }
  return lines;
}

/**
 * What /hoy answers about food, computed by code without the model: today's confirmed meals in local
 * time, their total and, with an active diet, what is left; and the pending meals, if any. Plain text.
 */
export function todayMeals({ meals, plans, timezone, now }: TodayMealsDeps): string {
  const today = localIsoDate(now, timezone);
  const eaten = meals.listConfirmed(today, today, timezone);
  const targets = (plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets ?? null;
  const progress = dayProgress(eaten.map((meal) => meal.totals), targets);
  const time = new Intl.DateTimeFormat("es-ES", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
  const lines: string[] = [];
  if (eaten.length === 0) lines.push("Hoy aún no has registrado ninguna comida.");
  else {
    lines.push(`Hoy llevas ${eaten.length === 1 ? "1 comida" : `${eaten.length} comidas`}:`);
    lines.push(...eaten.map((meal) => `- ${time.format(new Date(meal.eatenAt))} ${meal.type === null ? `${meal.description}:` : `${MEAL_TYPE_NAME[meal.type]}: ${meal.description},`} ${kcal(meal.totals.kcal)}`));
    lines.push(`Total: ${amounts(progress.eaten)}.`);
  }
  if (progress.target === null) lines.push("No tienes una dieta activa con la que compararlo.");
  else {
    lines.push(`Objetivo de tu dieta: ${amounts(progress.target)}.`);
    if (eaten.length > 0) lines.push(...remainderLines(progress.eaten, progress.target));
  }
  const pending = meals.listPending().sort((a, b) => a.eatenAt.localeCompare(b.eatenAt));
  if (pending.length > 0) {
    lines.push("Pendiente de confirmar:");
    lines.push(
      ...pending.map((meal) => `- ${mealLabel(meal.type, localIsoDate(new Date(meal.eatenAt), timezone), today)}: ${meal.description} (${kcal(meal.totals.kcal)})`),
    );
    lines.push(pending.length === 1 ? "Dime si la registro." : "Dime si las registro.");
  }
  return lines.join("\n");
}

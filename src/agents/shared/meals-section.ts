import { localIsoDate } from "../../domain/dates.ts";
import { mealLabel } from "../../domain/meals.ts";
import { shiftDate } from "../../domain/schedule.ts";
import type { MealsRepo, StoredMeal } from "../../storage/repos/meals-repo.ts";
import type { Section } from "./context.ts";

/** Confirmed meals shown without asking: today's and those of the two days before. */
const RECENT_DAYS = 3;

/** Every pending meal and the recent confirmed ones, each with its id, type and day. */
export function mealSection(meals: MealsRepo, { timezone, now }: { timezone: string; now: Date }): Section {
  const today = localIsoDate(now, timezone);
  const described = (meal: StoredMeal) =>
    `id ${meal.id}, ${mealLabel(meal.type, localIsoDate(new Date(meal.eatenAt), timezone), today)}, «${meal.description}», ${Math.round(meal.totals.kcal)} kcal`;
  const pending = meals.listPending().map((meal) => {
    const origin = meal.origin === "photo" ? "estimada a partir de una foto" : "contada por el usuario";
    const replaces = meal.replacesId === null ? "" : `; corrige la registrada con id ${meal.replacesId}`;
    return `- Comida pendiente de confirmar: ${described(meal)} (${origin}${replaces}).`;
  });
  const confirmed = meals.listConfirmed(shiftDate(today, 1 - RECENT_DAYS), today, timezone).map((meal) => `- Registrada: ${described(meal)}.`);
  return {
    title: "Comidas",
    body: [...(pending.length === 0 ? ["Sin comida pendiente de confirmar."] : pending), ...confirmed].join("\n"),
  };
}

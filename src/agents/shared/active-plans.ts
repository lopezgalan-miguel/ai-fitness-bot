import { DAY_ES } from "../../domain/profile-form.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { StoredDietPlan } from "../dietitian/tools/index.ts";
import type { StoredRoutinePlan } from "../trainer/tools/index.ts";
import type { Section } from "./context.ts";

/** The active diet in two lines, for the trainer. */
export function activeDietSection(plans: PlansRepo): Section {
  const active = plans.getActive("diet");
  if (active === null) return { title: "Dieta activa", body: "Sin dieta activa." };
  const { targets, phase, plan } = active.content as StoredDietPlan;
  const meals = [...new Set(plan.days.flatMap((day) => day.meals.map((meal) => meal.name)))];
  return {
    title: "Dieta activa",
    body:
      `Versión ${active.version} (${phase}): ${targets.targetKcal} kcal al día, ${targets.proteinG} g de proteínas, ` +
      `${targets.carbsG} g de hidratos y ${targets.fatG} g de grasas. Comidas: ${meals.join(", ")}.`,
  };
}

/** The active routine, a line per day, for the dietitian. */
export function activeRoutineSection(plans: PlansRepo): Section {
  const active = plans.getActive("training");
  if (active === null) return { title: "Rutina activa", body: "Sin rutina activa." };
  const { plan, phase } = active.content as StoredRoutinePlan;
  const days = plan.days.map((day) => {
    const what = [
      ...("exercises" in day && day.exercises !== undefined ? day.exercises.map((e) => e.exercise) : []),
      ...("activity" in day && day.activity !== undefined ? [`${day.activity.type}, ${day.activity.durationMin} min`] : []),
    ];
    return `- ${day.name}${day.weekday === undefined ? "" : ` (${DAY_ES[day.weekday]})`}: ${what.join(", ")}.`;
  });
  return { title: "Rutina activa", body: [`Versión ${active.version} (${phase}).`, ...days].join("\n") };
}

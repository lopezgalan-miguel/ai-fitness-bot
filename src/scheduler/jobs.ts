import { todayWorkout } from "../agents/trainer/today.ts";
import { routineProgress, type StoredRoutinePlan } from "../agents/trainer/tools/index.ts";
import type { StoredDietPlan } from "../agents/dietitian/tools/index.ts";
import type { Speaker } from "../agents/shared/speakers.ts";
import { mealAverages, plannedSessions, weekRange, type CheckinWeek } from "../domain/checkin.ts";
import { localIsoDate } from "../domain/dates.ts";
import { mealLabel } from "../domain/meals.ts";
import { DAY_ES } from "../domain/profile-form.ts";
import { weekdayOf } from "../domain/schedule.ts";
import { sessionForToday, trainedDays } from "../domain/training.ts";
import type { MealsRepo, StoredMeal } from "../storage/repos/meals-repo.ts";
import type { PlansRepo } from "../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../storage/repos/profile-repo.ts";
import type { Reminder, ReminderType } from "../storage/repos/reminders-repo.ts";
import type { WorkoutsRepo } from "../storage/repos/workouts-repo.ts";

export type JobDeps = { plans: PlansRepo; workouts: WorkoutsRepo; meals: MealsRepo; profiles: ProfileRepo; timezone: string };
/** `checkin`: the message opens a check-in of that date, once sent. */
export type ProactiveMessage = { speaker: Speaker; text: string; checkin?: NewCheckin };
export type NewCheckin = { date: string; week: CheckinWeek };

/** What each reminder is called, for the user and for the manager's history. */
export const REMINDER_NAMES: Record<ReminderType, string> = {
  workout: "recordatorio de entreno",
  meal: "recordatorio de comida",
  log: "recordatorio de registro pendiente",
  checkin: "check-in semanal",
};

export const MEAL_REMINDER = "Es hora de comer. Cuando termines, cuéntame qué has comido o mándame una foto y lo registro.";

const trainedOn = ({ workouts }: JobDeps, date: string) =>
  workouts.sessions({ fromDate: date }).some((s) => s.date === date) || workouts.activities({ fromDate: date }).some((a) => a.date === date);

/** Today's session still to be done; null on a rest day, without a routine or once trained. */
function pendingSession(deps: JobDeps, date: string) {
  const active = deps.plans.getActive("training");
  if (active === null || trainedOn(deps, date)) return null;
  const session = sessionForToday((active.content as StoredRoutinePlan).plan, weekdayOf(date), deps.workouts.lastRoutineDay());
  return session.day === null ? null : session;
}

function workoutReminder(deps: JobDeps, { schedule }: Reminder, now: Date): string | null {
  const date = localIsoDate(now, deps.timezone);
  const session = pendingSession(deps, date);
  if (session === null) return null;
  // A rotation does not say which days are for training: an everyday reminder follows the profile's.
  const days = deps.profiles.get()?.trainingDays ?? [];
  if (session.why === "rotation" && schedule.days.length === 7 && days.length > 0 && !days.includes(weekdayOf(date))) return null;
  return todayWorkout({ plans: deps.plans, workouts: deps.workouts, timezone: deps.timezone, now });
}

function logReminder(deps: JobDeps, now: Date): string | null {
  const date = localIsoDate(now, deps.timezone);
  const missing: string[] = [];
  const session = pendingSession(deps, date);
  if (session?.why === "weekday") missing.push(`- El entreno de hoy (${session.day.name}). Si lo has hecho, cuéntame qué tal.`);
  const dayOf = (meal: StoredMeal) => localIsoDate(new Date(meal.eatenAt), deps.timezone);
  const pending = deps.meals.listPending();
  for (const meal of pending) {
    missing.push(`- Confirmar ${mealLabel(meal.type, dayOf(meal), date)}: ${meal.description} (${Math.round(meal.totals.kcal)} kcal). ¿La registro?`);
  }
  if (!pending.some((meal) => dayOf(meal) === date) && deps.meals.listConfirmed(date, date, deps.timezone).length === 0) missing.push("- Las comidas de hoy: no hay ninguna registrada.");
  return missing.length === 0 ? null : `Te queda por apuntar:\n${missing.join("\n")}`;
}

/** The message of a reminder, by code; null when today there is nothing to say. */
export function reminderMessage(deps: JobDeps, reminder: Reminder, now: Date): ProactiveMessage | null {
  const say = (speaker: Speaker, text: string | null) => (text === null ? null : { speaker, text });
  if (reminder.type === "workout") return say("trainer", workoutReminder(deps, reminder, now));
  if (reminder.type === "meal") return say("dietitian", reminder.text ?? MEAL_REMINDER);
  return say("manager", logReminder(deps, now));
}

/** The figures of the seven full days before a date. */
function weekOf(deps: JobDeps, date: string, now: Date): CheckinWeek {
  const range = weekRange(date);
  const within = (entry: { date: string }) => entry.date >= range.from && entry.date <= range.to;
  const routine = deps.plans.getActive("training");
  const startedOn = routine === null ? null : (routineProgress(routine, deps.timezone, now, null)?.startedOn ?? null);
  const meals = deps.meals.listConfirmed(range.from, range.to, deps.timezone);
  const targets = (deps.plans.getActive("diet")?.content as StoredDietPlan | undefined)?.targets;
  return {
    ...range,
    strengthSessions: trainedDays(deps.workouts.sessions({ fromDate: range.from }).filter(within)),
    activities: deps.workouts.activities({ fromDate: range.from }).filter(within).length,
    plannedSessions:
      routine === null || startedOn === null ? null : plannedSessions((routine.content as StoredRoutinePlan).plan, startedOn, range),
    meals: mealAverages(meals.map((meal) => ({ date: localIsoDate(new Date(meal.eatenAt), deps.timezone), totals: meal.totals }))),
    target: targets === undefined ? null : { kcal: targets.targetKcal, proteinG: targets.proteinG },
  };
}

/** "domingo 18". */
export const dayName = (date: string) => `${DAY_ES[weekdayOf(date)]} ${Number(date.slice(8))}`;

/** The week in two lines, for the user, the manager and the specialists alike. */
export function weekLines(week: CheckinWeek): string[] {
  const done = week.strengthSessions + week.activities;
  const kinds = done === 0 ? "" : ` (fuerza: ${week.strengthSessions}; otras actividades: ${week.activities})`;
  const lines = [`- Entrenos: ${done}${week.plannedSessions === null ? "" : ` de ${week.plannedSessions} previstos`}${kinds}.`];
  if (week.meals === null) lines.push("- Comidas: ninguna registrada.");
  else {
    const { days, average } = week.meals;
    const { target } = week;
    const goal = target === null ? "" : `; el objetivo de la dieta es de ${Math.round(target.kcal)} kcal y ${Math.round(target.proteinG)} g`;
    lines.push(
      `- Comidas: ${days === 1 ? "1 día registrado" : `${days} días registrados`}, con una media de ${Math.round(average.kcal)} kcal y ` +
        `${Math.round(average.proteinG)} g de proteínas al día${goal}.`,
    );
  }
  return lines;
}

/** Instead of a new check-in, when the user answered the last one and it could not be finished. */
export const UNFINISHED_CHECKIN: ProactiveMessage = {
  speaker: "manager",
  text: "Tenemos un check-in a medias: ya me diste tus respuestas y falta cerrarlo. Escríbeme «seguimos» y lo terminamos.",
};

/** The weekly check-in: the figures of the week and the questions, in one message. */
export function checkinMessage(deps: JobDeps, now: Date): ProactiveMessage & { checkin: NewCheckin } {
  const date = localIsoDate(now, deps.timezone);
  const week = weekOf(deps, date, now);
  const text = [
    `Toca el check-in semanal. Así ha ido del ${dayName(week.from)} al ${dayName(week.to)}, según lo que has registrado:`,
    ...weekLines(week),
    "",
    "Contéstame en un solo mensaje:",
    "- Tu peso de hoy.",
    "- Del 1 (muy bajo) al 5 (muy alto): cuánto has seguido la dieta y la rutina, energía, hambre y calidad del sueño.",
    "- Si has tenido molestias o dolor, y cualquier otra cosa que deba saber.",
  ].join("\n");
  return { speaker: "manager", text, checkin: { date, week } };
}

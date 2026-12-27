import { todayWorkout } from "../agents/trainer/today.ts";
import { routineProgress, type StoredRoutinePlan } from "../agents/trainer/tools/index.ts";
import type { StoredDietPlan } from "../agents/dietitian/tools/index.ts";
import type { OutgoingDocument } from "../channels/channel.ts";
import type { Speaker } from "../agents/shared/speakers.ts";
import { mealAverages, plannedSessions, weekRange, type CheckinWeek } from "../domain/checkin.ts";
import { localIsoDate } from "../domain/dates.ts";
import { mealLabel, type MealType } from "../domain/meals.ts";
import { DAY_ES } from "../domain/profile-form.ts";
import { datesOf } from "../domain/period-report.ts";
import { missingProfileFields } from "../domain/profile.ts";
import { instantOf, lastDue, shiftDate, weekdayOf, type Schedule } from "../domain/schedule.ts";
import { BODY_PAUSE_SETTING } from "../progress/record.ts";
import { sessionForToday, trainedDays } from "../domain/training.ts";
import type { DayMarksRepo } from "../storage/repos/day-marks-repo.ts";
import type { MealsRepo, StoredMeal } from "../storage/repos/meals-repo.ts";
import type { PlansRepo } from "../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../storage/repos/profile-repo.ts";
import type { Reminder, ReminderType } from "../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";
import type { WorkoutsRepo } from "../storage/repos/workouts-repo.ts";

export type JobDeps = { plans: PlansRepo; workouts: WorkoutsRepo; meals: MealsRepo; profiles: ProfileRepo; marks: DayMarksRepo; settings: SettingsRepo; timezone: string };
/** `checkin`: the message opens a check-in of that date, once sent. `asksMeals`: the pending meals it asks to confirm. */
export type ProactiveMessage = { speaker: Speaker; text: string; checkin?: NewCheckin; documents?: OutgoingDocument[]; asksMeals?: number[] };
export type NewCheckin = { date: string; week: CheckinWeek };

/** What each reminder is called, for the user and for the manager's history. */
export const REMINDER_NAMES: Record<ReminderType, string> = {
  workout: "recordatorio de entreno",
  meal: "recordatorio de comida",
  log: "recordatorio de registro pendiente",
  checkin: "check-in semanal",
  report: "informe de comidas y entrenos",
};

export const MEAL_REMINDER = "A la mesa, que lo demás puede esperar. Cuando termines, cuéntame qué ha caído o mándame una foto y lo registro.";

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

/** The meals almost everyone has: the ones to miss in a day that has others. */
const MAIN_MEALS: readonly (readonly [MealType, string])[] = [["breakfast", "el desayuno"], ["lunch", "la comida"], ["dinner", "la cena"]];
const MAX_DATES = 10;
const list = new Intl.ListFormat("es-ES", { type: "conjunction" });
const dates = (days: string[]) =>
  list.format(days.length <= MAX_DATES ? days.map(dayName) : [...days.slice(0, MAX_DATES).map(dayName), `${days.length - MAX_DATES} días más`]);

/** Whether a day was for training: by the routine or, if it has no weekdays, by the profile. */
function isTrainingDay(deps: JobDeps, date: string): boolean {
  const days = (deps.plans.getActive("training")?.content as StoredRoutinePlan | undefined)?.plan.days ?? [];
  const weekday = weekdayOf(date);
  if (days.some((day) => day.weekday !== undefined)) return days.some((day) => day.weekday === weekday);
  return (deps.profiles.get()?.trainingDays ?? []).includes(weekday);
}

/** The days a question covers: today or, when it comes once a week or a month, those since the one before. */
function askedDays(schedule: Schedule, today: string, timezone: string): string[] {
  if (schedule.monthDay === undefined && schedule.days.length > 1) return [today];
  const previous = lastDue(schedule, new Date(instantOf(today, "00:00", timezone).getTime() - 1), timezone);
  return previous === null ? [today] : datesOf({ from: shiftDate(localIsoDate(previous, timezone), 1), to: today });
}

/** What is still to be logged, or null. Never about meals while the user's health has the tracking paused. */
function logReminder(deps: JobDeps, { schedule }: Reminder, now: Date): string | null {
  if (missingProfileFields(deps.profiles.get()).length > 0) return null;
  const today = localIsoDate(now, deps.timezone);
  const days = askedDays(schedule, today, deps.timezone);
  const from = days[0] as string;
  const missing: string[] = [];

  const rested = deps.marks.dates("no_training", from, today);
  const untrained = days.filter((date) => isTrainingDay(deps, date) && !rested.has(date) && !trainedOn(deps, date));
  if (days.length > 1) {
    if (untrained.length > 0) missing.push(`- Entreno: sin apuntar ${dates(untrained)}. Cuéntame qué hiciste, o dime si no entrenaste.`);
  } else if (untrained.length > 0) {
    const name = pendingSession(deps, today)?.day.name;
    missing.push(`- El entreno de hoy${name === undefined ? "" : ` (${name})`}. Cuéntame qué tal, o dime si no has entrenado.`);
  }

  if (deps.settings.get(BODY_PAUSE_SETTING) === null) missing.push(...missingMeals(deps, days, today));
  return missing.length === 0 ? null : `Antes de cerrar, falta por apuntar:\n${missing.join("\n")}`;
}

function missingMeals(deps: JobDeps, days: string[], today: string): string[] {
  const from = days[0] as string;
  const dayOf = (meal: StoredMeal) => localIsoDate(new Date(meal.eatenAt), deps.timezone);
  const pending = deps.meals.listPending();
  const lines = pending.map(
    (meal) => `- Confirmar ${mealLabel(meal.type, dayOf(meal), today)}: ${meal.description} (${Math.round(meal.totals.kcal)} kcal). ¿La registro?`,
  );
  const known = [...pending, ...deps.meals.listConfirmed(from, today, deps.timezone)];
  const closed = deps.marks.dates("meals_closed", from, today);
  const empty = days.filter((date) => !closed.has(date) && !known.some((meal) => dayOf(meal) === date));
  if (days.length > 1) return empty.length === 0 ? lines : [...lines, `- Comidas: sin nada apuntado ${dates(empty)}.`];
  if (empty.length > 0) return [...lines, "- Las comidas de hoy: no hay ninguna registrada."];
  const own = known.filter((meal) => dayOf(meal) === today);
  // One from before the types could be any of them.
  if (closed.has(today) || own.some((meal) => meal.type === null)) return lines;
  const names = MAIN_MEALS.filter(([type]) => !own.some((meal) => meal.type === type)).map(([, name]) => name);
  if (names.length === 0) return lines;
  return [...lines, `- Comidas de hoy: ${names.length === 1 ? "falta" : "faltan"} ${list.format(names)}. Si no vas a apuntar más, dímelo.`];
}

/** The message of a reminder, by code; null when today there is nothing to say. */
export function reminderMessage(deps: JobDeps, reminder: Reminder, now: Date): ProactiveMessage | null {
  const say = (speaker: Speaker, text: string | null) => (text === null ? null : { speaker, text });
  if (reminder.type === "workout") return say("trainer", workoutReminder(deps, reminder, now));
  if (reminder.type === "meal") return say("dietitian", reminder.text ?? MEAL_REMINDER);
  const message = say("manager", logReminder(deps, reminder, now));
  if (message === null || deps.settings.get(BODY_PAUSE_SETTING) !== null) return message;
  return { ...message, asksMeals: deps.meals.listPending().map((meal) => meal.id) };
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
  text: "Dejamos el check-in a medias: tú ya hiciste tu parte y falta cerrarlo. Escríbeme «seguimos» y lo terminamos.",
};

/** The weekly check-in: the figures of the week and the questions, in one message. */
export function checkinMessage(deps: JobDeps, now: Date): ProactiveMessage & { checkin: NewCheckin } {
  const date = localIsoDate(now, deps.timezone);
  const week = weekOf(deps, date, now);
  const text = [
    `Toca el check-in semanal. Siéntate un momento y miramos la semana, del ${dayName(week.from)} al ${dayName(week.to)}, con lo que has registrado:`,
    ...weekLines(week),
    "",
    "Ahora te toca a ti. En un solo mensaje:",
    "- Tu peso de hoy.",
    "- Del 1 (muy bajo) al 5 (muy alto): cuánto has seguido la dieta y la rutina, energía, hambre y calidad del sueño.",
    "- Si has tenido molestias o dolor, y cualquier otra cosa que deba saber. Aquí no se aprueba ni se suspende: cuéntamelo como ha sido.",
  ].join("\n");
  return { speaker: "manager", text, checkin: { date, week } };
}

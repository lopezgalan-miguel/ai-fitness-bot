import type { DateRange } from "./checkin.ts";
import { weekRange } from "./checkin.ts";
import type { Targets, Totals } from "./diet.ts";
import { activityMet, burnedKcal, strengthMet } from "./energy.ts";
import { shiftDate, weekdayOf, type Schedule } from "./schedule.ts";
import { sessionMinutes } from "./training-methods.ts";
import { exerciseKey, topSet, type Intensity, type RoutineDay, type RoutinePlan, type SetEntry } from "./training.ts";

const round1 = (value: number) => Math.round(value * 10) / 10 || 0;
const sum = (values: readonly number[]) => values.reduce((total, value) => total + value, 0);
const mean = (values: readonly number[]) => (values.length === 0 ? null : sum(values) / values.length);

/** The full month before a date. */
export function previousMonth(date: string): DateRange {
  const to = shiftDate(`${date.slice(0, 8)}01`, -1);
  return { from: `${to.slice(0, 8)}01`, to };
}

/** The month up to a date; on its first day, the month before: there is nothing else to tell yet. */
export const monthToDate = (date: string): DateRange => (date.endsWith("-01") ? previousMonth(date) : { from: `${date.slice(0, 8)}01`, to: date });

/** What a report that comes on a date looks at: the month so far on its last day, the month before on any other, or the last seven full days. */
export function reportRange({ monthDay }: Schedule, date: string): DateRange {
  if (monthDay === undefined) return weekRange(date);
  return monthDay === "last" ? { from: `${date.slice(0, 8)}01`, to: date } : previousMonth(date);
}

export function datesOf({ from, to }: DateRange): string[] {
  const dates: string[] = [];
  for (let date = from; date <= to; date = shiftDate(date, 1)) dates.push(date);
  return dates;
}

/** "enero de 2026", "del 1 al 15 de enero de 2026". */
export function rangeName({ from, to }: DateRange): string {
  const show = (date: string, options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", ...options }).format(new Date(`${date}T00:00:00Z`));
  const month = show(to, { month: "long", year: "numeric" });
  if (from.slice(0, 7) !== to.slice(0, 7)) return `del ${show(from, { dateStyle: "long" })} al ${show(to, { dateStyle: "long" })}`;
  if (from.endsWith("-01") && shiftDate(to, 1).endsWith("-01")) return month;
  return `del ${Number(from.slice(8))} al ${Number(to.slice(8))} de ${month}`;
}

/** `closed`: nothing logged, and the user said so. `in_progress`: today, which is not over. */
export type MealDayStatus = "within" | "over" | "under" | "no_target" | "missing" | "closed" | "in_progress";
export type MealDay = {
  date: string;
  meals: number;
  eaten: Totals | null;
  targetKcal: number | null;
  deviationKcal: number | null;
  deviationPct: number | null;
  status: MealDayStatus;
};
export type MealReport = {
  days: MealDay[];
  /** Days over with meals, and without them. A day without meals is not a day of 0 kcal: it is left out of every average. */
  loggedDays: number;
  missingDays: number;
  average: Totals | null;
  averageTarget: Totals | null;
  /** Days with meals and a target, and how they went. */
  comparedDays: number;
  within: number;
  over: number;
  under: number;
  averageDeviationKcal: number | null;
  averageDeviationPct: number | null;
  tolerancePct: number;
};

const KEYS = ["kcal", "proteinG", "carbsG", "fatG"] as const;
function averageOf(days: readonly Totals[]): Totals | null {
  if (days.length === 0) return null;
  const [kcal, proteinG, carbsG, fatG] = KEYS.map((key) => round1(sum(days.map((day) => day[key])) / days.length)) as [number, number, number, number];
  return { kcal, proteinG, carbsG, fatG };
}

/** What was eaten each day against the target of the diet active that day. */
export function summarizeMeals(input: {
  range: DateRange;
  today: string;
  meals: readonly { date: string; totals: Totals }[];
  targetOn: (date: string) => Targets | null;
  /** Days the user said there was nothing (more) to log. */
  closed: ReadonlySet<string>;
  tolerancePct: number;
}): MealReport {
  const { range, today, meals, targetOn, closed, tolerancePct } = input;
  const days = datesOf(range).map((date): MealDay => {
    const own = meals.filter((meal) => meal.date === date).map((meal) => meal.totals);
    const targetKcal = targetOn(date)?.targetKcal ?? null;
    const base = { date, meals: own.length, targetKcal };
    if (own.length === 0) {
      return { ...base, eaten: null, deviationKcal: null, deviationPct: null, status: date === today ? "in_progress" : closed.has(date) ? "closed" : "missing" };
    }
    const [kcal, proteinG, carbsG, fatG] = KEYS.map((key) => round1(sum(own.map((t) => t[key])))) as [number, number, number, number];
    const deviationKcal = targetKcal === null ? null : round1(kcal - targetKcal);
    const deviationPct = targetKcal === null || deviationKcal === null ? null : round1((deviationKcal / targetKcal) * 100);
    const status: MealDayStatus =
      date === today ? "in_progress" : deviationPct === null ? "no_target" : Math.abs(deviationPct) <= tolerancePct ? "within" : deviationPct > 0 ? "over" : "under";
    return { ...base, eaten: { kcal, proteinG, carbsG, fatG }, deviationKcal, deviationPct, status };
  });
  const over = days.filter((day) => day.status !== "in_progress");
  const logged = over.filter((day) => day.eaten !== null);
  const compared = logged.filter((day) => day.targetKcal !== null);
  const targets = compared.map((day) => targetOn(day.date) as Targets).map((t): Totals => ({ kcal: t.targetKcal, proteinG: t.proteinG, carbsG: t.carbsG, fatG: t.fatG }));
  const deviation = mean(compared.map((day) => day.deviationKcal as number));
  const targetKcal = mean(targets.map((t) => t.kcal));
  const count = (status: MealDayStatus) => compared.filter((day) => day.status === status).length;
  return {
    days,
    loggedDays: logged.length,
    missingDays: over.length - logged.length,
    average: averageOf(logged.map((day) => day.eaten as Totals)),
    averageTarget: averageOf(targets),
    comparedDays: compared.length,
    within: count("within"),
    over: count("over"),
    under: count("under"),
    averageDeviationKcal: deviation === null ? null : round1(deviation),
    averageDeviationPct: deviation === null || targetKcal === null ? null : round1((deviation / targetKcal) * 100),
    tolerancePct,
  };
}

type Session = {
  date: string;
  routineDay: string | null;
  perceivedEffort: number | null;
  durationMin: number | null;
  sets: readonly (SetEntry & { exercise: string })[];
};
type Activity = { date: string; type: string; durationMin: number; intensity: Intensity; routineDay: string | null };

/** `minutesEstimated`: the user did not say how long it took. `kcal` null: no weight, or no figure for the activity. */
export type TrainingEntry = { date: string; kind: string; what: string; minutes: number; minutesEstimated: boolean; kcal: number | null };
/** `said`: the user said they did not train; otherwise it is only that nothing was logged. */
export type MissedSession = { date: string; session: string; said: boolean };
type DatedSet = { date: string; reps: number; loadKg: number | null; unit?: "seconds" };
export type TrainingReport = {
  trainedDays: number;
  planned: { total: number; done: number; missed: MissedSession[] } | null;
  minutes: number;
  kcal: number | null;
  withoutEstimate: string[];
  kinds: { name: string; sessions: number; minutes: number; kcal: number | null }[];
  days: TrainingEntry[];
  progress: { exercise: string; first: DatedSet; last: DatedSet }[];
};

const STRENGTH = "Fuerza";
const MAX_PROGRESS = 12;
/** The Monday of a date's week. */
const mondayOf = (date: string) => shiftDate(date, -((new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7));
const sameName = (a: string, b: string) => exerciseKey(a) === exerciseKey(b);
const kcalSum = (values: readonly (number | null)[]) => {
  const known = values.filter((value) => value !== null);
  return known.length === 0 ? null : sum(known);
};

/** How long a day's strength took: what the user said; if not, the routine's session or, out of it, the sets done. */
function strengthMinutes(sessions: readonly Session[], day: RoutineDay | undefined): { minutes: number; minutesEstimated: boolean } {
  const told = sessions.flatMap((session) => session.durationMin ?? []);
  if (told.length > 0) return { minutes: sum(told), minutesEstimated: false };
  const sets = sessions.flatMap((session) => session.sets);
  const minutes =
    day !== undefined && day.exercises.length > 0
      ? sessionMinutes(day.exercises)
      : sessionMinutes(sets.map(({ reps, unit }) => ({ sets: 1, repMin: reps, repMax: reps, ...(unit === undefined ? {} : { unit }) })));
  return { minutes, minutesEstimated: true };
}

/** What was trained, against what the routine active each day asked for. */
export function summarizeTraining(input: {
  range: DateRange;
  today: string;
  sessions: readonly Session[];
  activities: readonly Activity[];
  planOn: (date: string) => RoutinePlan | null;
  weightOn: (date: string) => number | null;
  /** Days the user said they did not train. */
  notTrained: ReadonlySet<string>;
}): TrainingReport {
  const { range, today, planOn, weightOn, notTrained } = input;
  const within = ({ date }: { date: string }) => date >= range.from && date <= range.to;
  const sessions = input.sessions.filter(within);
  const activities = input.activities.filter(within);
  const kcalOf = (date: string, met: number | null, minutes: number) => {
    const weightKg = weightOn(date);
    return met === null || weightKg === null ? null : burnedKcal(met, weightKg, minutes);
  };

  // A workout told in several messages is one.
  const strength = [...new Set(sessions.map(({ date }) => date))].map((date): TrainingEntry => {
    const own = sessions.filter((session) => session.date === date);
    const name = own.find((session) => session.routineDay !== null)?.routineDay ?? null;
    const day = name === null ? undefined : planOn(date)?.days.find((d) => sameName(d.name, name));
    const time = strengthMinutes(own, day);
    const efforts = own.flatMap((session) => session.perceivedEffort ?? []);
    const met = strengthMet(efforts.length === 0 ? null : Math.max(...efforts));
    return { date, kind: STRENGTH, what: name === null ? STRENGTH : `${STRENGTH} (${name})`, ...time, kcal: kcalOf(date, met, time.minutes) };
  });
  const others = activities.map(
    ({ date, type, durationMin, intensity }): TrainingEntry => ({
      date, kind: type, what: type, minutes: durationMin, minutesEstimated: false, kcal: kcalOf(date, activityMet(type, intensity), durationMin),
    }),
  );
  const days = [...strength, ...others].sort((a, b) => a.date.localeCompare(b.date));

  const kinds = new Map<string, TrainingEntry[]>();
  for (const entry of days) kinds.set(exerciseKey(entry.kind), [...(kinds.get(exerciseKey(entry.kind)) ?? []), entry]);

  return {
    trainedDays: new Set(days.map(({ date }) => date)).size,
    planned: plannedOf(range, today, [...sessions, ...activities], planOn, notTrained),
    minutes: sum(days.map(({ minutes }) => minutes)),
    kcal: kcalSum(days.map(({ kcal }) => kcal)),
    withoutEstimate: [...new Set(days.filter(({ kcal }) => kcal === null).map(({ kind }) => kind))],
    kinds: [...kinds.values()]
      .map((entries) => ({
        name: (entries[0] as TrainingEntry).kind,
        sessions: entries.length,
        minutes: sum(entries.map(({ minutes }) => minutes)),
        kcal: kcalSum(entries.map(({ kcal }) => kcal)),
      }))
      .sort((a, b) => b.sessions - a.sessions),
    days,
    progress: progressOf(sessions),
  };
}

function plannedOf(
  range: DateRange,
  today: string,
  logs: readonly { date: string; routineDay: string | null }[],
  planOn: (date: string) => RoutinePlan | null,
  notTrained: ReadonlySet<string>,
): TrainingReport["planned"] {
  const trained = new Set(logs.map(({ date }) => date));
  // Today counts once trained: until then it is not over.
  const dates = datesOf(range).filter((date) => date < today || trained.has(date));
  const sessionOn = (date: string) => planOn(date)?.days.find((day) => day.weekday === weekdayOf(date));
  const missed: MissedSession[] = [];
  let fixed = 0;
  let expected = 0;
  let rotationTrained = 0;
  for (const date of dates) {
    const plan = planOn(date);
    if (plan === null) continue;
    if (!plan.days.some((day) => day.weekday !== undefined)) {
      if (plan.sessionsPerWeek === undefined) continue;
      expected += plan.sessionsPerWeek / 7;
      if (trained.has(date)) rotationTrained += 1;
      continue;
    }
    const session = sessionOn(date);
    if (session === undefined) continue;
    fixed += 1;
    // Done another day of its week that had no session of its own.
    const moved = logs.some(
      (log) => log.routineDay !== null && sameName(log.routineDay, session.name) && mondayOf(log.date) === mondayOf(date) && sessionOn(log.date) === undefined,
    );
    if (!trained.has(date) && !moved) missed.push({ date, session: session.name, said: notTrained.has(date) });
  }
  const rotation = Math.round(expected);
  if (fixed + rotation === 0) return null;
  return { total: fixed + rotation, done: fixed - missed.length + Math.min(rotationTrained, rotation), missed };
}

/** The heaviest set of the first and the last day of each exercise done on two days or more, the most done first. */
function progressOf(sessions: readonly Session[]): TrainingReport["progress"] {
  const byExercise = new Map<string, Map<string, SetEntry[]>>();
  for (const { date, sets } of sessions) {
    for (const { exercise, ...set } of sets) {
      const dates = byExercise.get(exercise) ?? new Map<string, SetEntry[]>();
      dates.set(date, [...(dates.get(date) ?? []), set]);
      byExercise.set(exercise, dates);
    }
  }
  const top = ([date, sets]: [string, SetEntry[]]): DatedSet => {
    const { reps, loadKg, unit } = topSet(sets);
    return { date, reps, loadKg, ...(unit === undefined ? {} : { unit }) };
  };
  return [...byExercise]
    .filter(([, dates]) => dates.size >= 2)
    .sort((a, b) => b[1].size - a[1].size)
    .slice(0, MAX_PROGRESS)
    .map(([exercise, dates]) => {
      const ordered = [...dates].sort(([a], [b]) => a.localeCompare(b));
      return { exercise, first: top(ordered[0] as [string, SetEntry[]]), last: top(ordered.at(-1) as [string, SetEntry[]]) };
    });
}

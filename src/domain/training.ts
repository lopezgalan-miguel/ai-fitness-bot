import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import type { Range } from "./criteria.ts";
import { localIsoDate } from "./dates.ts";
import { foodKey } from "./foods.ts";
import { WEEKDAYS } from "./profile.ts";

export const MUSCLE_GROUPS = [
  "chest",
  "back",
  "shoulders",
  "biceps",
  "triceps",
  "forearms",
  "abs",
  "glutes",
  "quads",
  "hamstrings",
  "calves",
] as const;
export type MuscleGroup = (typeof MUSCLE_GROUPS)[number];

export const MUSCLE_GROUP_LABELS: Record<MuscleGroup, string> = {
  chest: "pecho",
  back: "espalda",
  shoulders: "hombros",
  biceps: "bíceps",
  triceps: "tríceps",
  forearms: "antebrazos",
  abs: "abdomen",
  glutes: "glúteos",
  quads: "cuádriceps",
  hamstrings: "isquiotibiales",
  calves: "gemelos",
};

const LOWER_BODY: readonly MuscleGroup[] = ["glutes", "quads", "hamstrings", "calves"];

/** Lower body groups take the larger load increment. */
export function isLowerBody(group: MuscleGroup): boolean {
  return LOWER_BODY.includes(group);
}

/** Closed list of movement patterns: an injury's restrictions and each exercise speak this language. */
export const MOVEMENT_PATTERNS = [
  "axial_load",
  "overhead",
  "horizontal_push",
  "horizontal_pull",
  "vertical_pull",
  "hip_hinge",
  "squat",
  "lunge",
  "knee_extension",
  "impact",
  "spinal_flexion",
  "spinal_rotation",
  "grip",
  "wrist_load",
  "striking",
] as const;
export type MovementPattern = (typeof MOVEMENT_PATTERNS)[number];

export const MOVEMENT_PATTERN_LABELS: Record<MovementPattern, string> = {
  axial_load: "carga axial sobre la columna",
  overhead: "brazos por encima de la cabeza",
  horizontal_push: "empuje horizontal",
  horizontal_pull: "tracción horizontal",
  vertical_pull: "tracción vertical",
  hip_hinge: "bisagra de cadera",
  squat: "sentadilla (flexión de rodilla y cadera con carga)",
  lunge: "zancada (apoyo unilateral)",
  knee_extension: "extensión de rodilla aislada",
  impact: "impacto y saltos",
  spinal_flexion: "flexión de columna",
  spinal_rotation: "rotación de columna",
  grip: "agarre intenso",
  wrist_load: "carga sobre la muñeca en extensión",
  striking: "golpeo",
};

export const INTENSITIES = ["low", "moderate", "high"] as const;
export type Intensity = (typeof INTENSITIES)[number];
export const INTENSITY_LABELS: Record<Intensity, string> = { low: "baja", moderate: "moderada", high: "alta" };

/** What an exercise is done with: only dumbbells change the progression (their own load step). */
export const EQUIPMENT = ["barbell", "dumbbell", "kettlebell", "machine", "cable", "bodyweight", "other"] as const;
export type Equipment = (typeof EQUIPMENT)[number];

export const EQUIPMENT_LABELS: Record<Equipment, string> = {
  barbell: "barra",
  dumbbell: "mancuernas",
  kettlebell: "kettlebell",
  machine: "máquina",
  cable: "polea",
  bodyweight: "peso corporal",
  other: "otro",
};

const name = z.string().trim().min(1).max(80);

/** One exercise of the catalog. Only the main group counts for the weekly volume. */
export const exerciseSchema = z
  .object({
    name,
    aliases: z.array(name).max(10).default([]),
    muscleGroup: z.enum(MUSCLE_GROUPS),
    secondaryGroups: z.array(z.enum(MUSCLE_GROUPS)).max(5).default([]),
    patterns: z.array(z.enum(MOVEMENT_PATTERNS)).max(8).default([]),
    /** Optional: what it is done with. A dumbbell exercise goes up by the dumbbell step. */
    equipment: z.enum(EQUIPMENT).optional(),
  })
  .strict();
export type Exercise = z.infer<typeof exerciseSchema>;

/** Name key for matching, the same as for foods: lower case, no accents, single spaces. */
export function exerciseKey(value: string): string {
  return foodKey(value);
}

const reps = z.number().int().min(1).max(50);

/** Longest caution note of an exercise, in characters. */
export const CAUTION_MAX_LENGTH = 200;

/**
 * A qualitative concern of the physio about an exercise, kept after the third review: the exercise
 * shows with an asterisk and «Cuidado: …». Only the code writes it, never the trainer's save_plan.
 */
const caution = z.string().trim().min(1).max(CAUTION_MAX_LENGTH);

const routineExerciseSchema = z
  .object({
    /** Name in the catalog. */
    exercise: name,
    sets: z.number().int().min(1).max(10),
    repMin: reps,
    repMax: reps,
    /** Reps in reserve to aim for. */
    rir: z.number().min(0).max(5).optional(),
    notes: z.string().trim().max(200).optional(),
    caution: caution.optional(),
  })
  .strict()
  .refine((e) => e.repMin <= e.repMax, { message: "repMin no puede superar repMax", path: ["repMax"] });

const activitySchema = z
  .object({
    type: z.string().trim().min(1).max(60),
    durationMin: z.number().int().min(5).max(300),
    intensity: z.enum(INTENSITIES),
    /** Movement patterns it involves (boxing: striking, impact, wrist_load), checked against the injuries. */
    patterns: z.array(z.enum(MOVEMENT_PATTERNS)).max(8).optional(),
    caution: caution.optional(),
  })
  .strict();

const routineDaySchema = z
  .object({
    name: z.string().trim().min(1).max(60),
    weekday: z.enum(WEEKDAYS).optional(),
    exercises: z.array(routineExerciseSchema).max(15).default([]),
    /** A session that is not sets and reps, such as martial arts or cardio. */
    activity: activitySchema.optional(),
  })
  .strict()
  .refine((d) => d.exercises.length > 0 || d.activity !== undefined, "Cada día necesita al menos un ejercicio o una actividad");

/** A training routine: the content of a `training` plan. */
export const routinePlanSchema = z
  .object({
    days: z.array(routineDaySchema).min(1).max(7),
    /** The progression criterion, in words. */
    progression: z.string().trim().min(1).max(500),
    /**
     * Sessions a week of a routine in rotation: required when any day has no weekday, so the weekly
     * volume can be counted. Ignored when every day has its weekday (each day counts once).
     */
    sessionsPerWeek: z.number().int().min(1).max(14).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict()
  .superRefine(({ days, sessionsPerWeek }, ctx) => {
    if (sessionsPerWeek === undefined && days.some((day) => day.weekday === undefined)) {
      ctx.addIssue({
        code: "custom",
        path: ["sessionsPerWeek"],
        message: "Con días sin día de la semana (rotación), indica cuántas sesiones por semana (sessionsPerWeek, de 1 a 14)",
      });
    }
    const weekdays = new Set<string>();
    const names = new Set<string>();
    for (const [i, day] of days.entries()) {
      if (day.weekday !== undefined) {
        if (weekdays.has(day.weekday)) ctx.addIssue({ code: "custom", path: ["days", i, "weekday"], message: `Día de la semana repetido: ${day.weekday}` });
        weekdays.add(day.weekday);
      }
      const key = exerciseKey(day.name);
      if (names.has(key)) ctx.addIssue({ code: "custom", path: ["days", i, "name"], message: `Nombre de día repetido: ${day.name}` });
      names.add(key);
    }
  });
export type RoutinePlan = z.infer<typeof routinePlanSchema>;
export type RoutineDay = RoutinePlan["days"][number];

export type MuscleGroupSets = Partial<Record<MuscleGroup, number>>;

/** A concern of the physio's review about one exercise (or a day's activity) of a routine. */
export type RoutineConcern = { day: string; exercise: string; reason: string; suggestion?: string };

/** A caution the code wrote in a routine: the day, the exercise (or activity) and the note. */
export type RoutineCaution = { day: string; exercise: string; note: string };

/** Whether a routine has any exercise or activity with a caution. */
export function hasCautions(plan: RoutinePlan): boolean {
  return plan.days.some((day) => day.exercises.some((e) => e.caution !== undefined) || day.activity?.caution !== undefined);
}

/**
 * The concerns about a day and an exercise (or the day's activity) that the routine has, with the
 * routine's own names (no accents or case to match). A concern about anything else is dropped.
 */
export function knownConcerns(plan: RoutinePlan, concerns: RoutineConcern[]): RoutineConcern[] {
  const known: RoutineConcern[] = [];
  for (const concern of concerns) {
    const day = plan.days.find((d) => exerciseKey(d.name) === exerciseKey(concern.day));
    if (day === undefined) continue;
    const names = [...day.exercises.map((e) => e.exercise), ...(day.activity === undefined ? [] : [day.activity.type])];
    const exercise = names.find((name) => exerciseKey(name) === exerciseKey(concern.exercise));
    if (exercise === undefined) continue;
    known.push({ ...concern, day: day.name, exercise });
  }
  return known;
}

/** A note cut to the maximum length of a caution, with an ellipsis. */
const cautionNote = (text: string) =>
  text.length <= CAUTION_MAX_LENGTH ? text : `${text.slice(0, CAUTION_MAX_LENGTH - 1).trimEnd()}…`;

/**
 * A copy of the routine with each concern's reason as the caution of its exercise (or its day's
 * activity), joining the reasons of the same one. Concerns the routine does not have are ignored.
 */
export function withCautions(plan: RoutinePlan, concerns: RoutineConcern[]): { plan: RoutinePlan; cautions: RoutineCaution[] } {
  const reasons = new Map<string, { day: string; exercise: string; reasons: string[] }>();
  for (const concern of knownConcerns(plan, concerns)) {
    const key = `${exerciseKey(concern.day)}|${exerciseKey(concern.exercise)}`;
    const entry = reasons.get(key) ?? { day: concern.day, exercise: concern.exercise, reasons: [] };
    if (!entry.reasons.includes(concern.reason)) entry.reasons.push(concern.reason);
    reasons.set(key, entry);
  }
  const noteFor = (day: string, exercise: string) => {
    const entry = reasons.get(`${exerciseKey(day)}|${exerciseKey(exercise)}`);
    return entry === undefined ? undefined : cautionNote(entry.reasons.join("; "));
  };
  const marked: RoutinePlan = structuredClone(plan);
  for (const day of marked.days) {
    for (const entry of day.exercises) {
      const note = noteFor(day.name, entry.exercise);
      if (note !== undefined) entry.caution = note;
    }
    if (day.activity !== undefined) {
      const note = noteFor(day.name, day.activity.type);
      if (note !== undefined) day.activity.caution = note;
    }
  }
  const cautions = [...reasons.values()].map(({ day, exercise }) => ({ day, exercise, note: noteFor(day, exercise) as string }));
  return { plan: marked, cautions };
}

/** An exercise's name with the asterisk of a caution, if it has one. */
export const cautionLabel = (name: string, caution: string | undefined) => (caution === undefined ? name : `*${name}`);

/** «Día: *Ejercicio. Cuidado: …» for each exercise or activity of the routine with a caution. */
export function cautionLines(plan: RoutinePlan): string[] {
  return plan.days.flatMap((day) => [
    ...day.exercises
      .filter((e) => e.caution !== undefined)
      .map((e) => `${day.name}: *${e.exercise}. Cuidado: ${e.caution}`),
    ...(day.activity?.caution === undefined ? [] : [`${day.name}: *${day.activity.type}. Cuidado: ${day.activity.caution}`]),
  ]);
}

/**
 * How many times each day of the routine comes in a week: once if every day has its weekday; in
 * rotation, the sessions per week shared among the days.
 */
export function weeklyFactor(plan: RoutinePlan): number {
  if (plan.days.every((day) => day.weekday !== undefined) || plan.sessionsPerWeek === undefined) return 1;
  return plan.sessionsPerWeek / plan.days.length;
}

/**
 * Weekly sets by main muscle group, and the names that are not in the catalog (each once). In
 * rotation, each day's sets are scaled by sessions per week over the days of the routine, to 0.1.
 */
export function weeklySets(plan: RoutinePlan, catalog: (name: string) => Exercise | null): { sets: MuscleGroupSets; unknown: string[] } {
  const raw: MuscleGroupSets = {};
  const unknown: string[] = [];
  for (const day of plan.days) {
    for (const entry of day.exercises) {
      const exercise = catalog(entry.exercise);
      if (exercise === null) {
        if (!unknown.some((n) => exerciseKey(n) === exerciseKey(entry.exercise))) unknown.push(entry.exercise);
        continue;
      }
      raw[exercise.muscleGroup] = (raw[exercise.muscleGroup] ?? 0) + entry.sets;
    }
  }
  const factor = weeklyFactor(plan);
  const sets: MuscleGroupSets = {};
  for (const group of MUSCLE_GROUPS) {
    const value = raw[group];
    if (value !== undefined) sets[group] = Number((Math.round(value * factor * 10) / 10).toFixed(1));
  }
  return { sets, unknown };
}

export type GroupSets = { group: MuscleGroup; sets: number };

/** Groups above the maximum (rejected) and trained groups below the minimum (accepted with a note). */
export function checkVolume(sets: MuscleGroupSets, range: Range): { tooHigh: GroupSets[]; low: GroupSets[] } {
  const tooHigh: GroupSets[] = [];
  const low: GroupSets[] = [];
  for (const group of MUSCLE_GROUPS) {
    const value = sets[group] ?? 0;
    if (value > range.max) tooHigh.push({ group, sets: value });
    else if (value > 0 && value < range.min) low.push({ group, sets: value });
  }
  return { tooHigh, low };
}

/** What an injury rules out: patterns and muscle groups from the closed lists, plus free notes. */
export type Restriction = { avoidPatterns: MovementPattern[]; avoidMuscleGroups: MuscleGroup[]; notes?: string | undefined };
export type InjuryRestrictions = { id: number; zone: string; restrictions: Restriction };
export type ExerciseConflict = { injuryId: number; zone: string; reasons: string[] };

/** The injuries an exercise clashes with, and why, in Spanish. */
export function exerciseConflicts(exercise: Exercise, injuries: InjuryRestrictions[]): ExerciseConflict[] {
  const conflicts: ExerciseConflict[] = [];
  for (const injury of injuries) {
    const { avoidPatterns, avoidMuscleGroups } = injury.restrictions;
    const reasons = [
      ...exercise.patterns.filter((p) => avoidPatterns.includes(p)).map((p) => `implica ${MOVEMENT_PATTERN_LABELS[p]}`),
      ...(avoidMuscleGroups.includes(exercise.muscleGroup)
        ? [`trabaja ${MUSCLE_GROUP_LABELS[exercise.muscleGroup]} como grupo principal`]
        : []),
      ...exercise.secondaryGroups
        .filter((g) => avoidMuscleGroups.includes(g))
        .map((g) => `trabaja ${MUSCLE_GROUP_LABELS[g]} como grupo secundario`),
    ];
    if (reasons.length > 0) conflicts.push({ injuryId: injury.id, zone: injury.zone, reasons });
  }
  return conflicts;
}

/** The injuries an activity clashes with, by its movement patterns (an activity has no muscle groups). */
export function activityConflicts(
  activity: { type: string; patterns?: readonly MovementPattern[] | undefined },
  injuries: InjuryRestrictions[],
): ExerciseConflict[] {
  const patterns = activity.patterns ?? [];
  const conflicts: ExerciseConflict[] = [];
  for (const injury of injuries) {
    const reasons = patterns
      .filter((p) => injury.restrictions.avoidPatterns.includes(p))
      .map((p) => `implica ${MOVEMENT_PATTERN_LABELS[p]}`);
    if (reasons.length > 0) conflicts.push({ injuryId: injury.id, zone: injury.zone, reasons });
  }
  return conflicts;
}

/** A clash of the routine: `exercise` is the exercise name or, for a day's activity, its type. */
export type RoutineConflict = { day: string; exercise: string } & ExerciseConflict;

/**
 * Every exercise of the routine that clashes with an injury, and every day's activity that does by
 * its patterns. Exercises not in the catalog are skipped.
 */
export function routineConflicts(
  plan: RoutinePlan,
  catalog: (name: string) => Exercise | null,
  injuries: InjuryRestrictions[],
): RoutineConflict[] {
  const conflicts: RoutineConflict[] = [];
  for (const day of plan.days) {
    for (const entry of day.exercises) {
      const exercise = catalog(entry.exercise);
      if (exercise === null) continue;
      for (const conflict of exerciseConflicts(exercise, injuries)) {
        conflicts.push({ day: day.name, exercise: entry.exercise, ...conflict });
      }
    }
    if (day.activity !== undefined) {
      for (const conflict of activityConflicts(day.activity, injuries)) {
        conflicts.push({ day: day.name, exercise: day.activity.type, ...conflict });
      }
    }
  }
  return conflicts;
}

/** The catalog key of an exercise name: its canonical name if the catalog has it, else the name itself. */
const canonicalKey = (name: string, catalog: (name: string) => Exercise | null) => exerciseKey(catalog(name)?.name ?? name);

/**
 * The routine day a strength session belongs to: the one with most exercises in common with it, by
 * catalog key (aliases count as the same exercise), with at least one. A tie gives none.
 */
export function inferWorkoutDay(plan: RoutinePlan, exercises: string[], catalog: (name: string) => Exercise | null): string | null {
  const logged = new Set(exercises.map((name) => canonicalKey(name, catalog)));
  let best: { name: string; common: number } | null = null;
  let tied = false;
  for (const day of plan.days) {
    const common = new Set(day.exercises.map((e) => canonicalKey(e.exercise, catalog)).filter((key) => logged.has(key))).size;
    if (common === 0) continue;
    if (best === null || common > best.common) {
      best = { name: day.name, common };
      tied = false;
    } else if (common === best.common) tied = true;
  }
  return best === null || tied ? null : best.name;
}

/** The routine day an activity belongs to: the only one whose activity has the same type (no accents, no case). */
export function inferActivityDay(plan: RoutinePlan, type: string): string | null {
  const matches = plan.days.filter((day) => day.activity !== undefined && exerciseKey(day.activity.type) === exerciseKey(type));
  return matches.length === 1 ? (matches[0] as RoutineDay).name : null;
}

/** One logged set. A null load is bodyweight. */
export type SetEntry = { reps: number; loadKg: number | null; rir?: number | null };

const loadOf = (set: SetEntry) => set.loadKg ?? 0;
const round = (value: number, step: number) => Math.round(value / step) * step;
const roundKg = (value: number) => Number(round(value, 0.01).toFixed(2));

/** The heaviest set; among equals, the one with more reps. */
export function topSet(sets: SetEntry[]): SetEntry {
  const [first, ...rest] = sets;
  if (first === undefined) throw new Error("topSet needs at least one set");
  return rest.reduce((best, set) => {
    if (loadOf(set) !== loadOf(best)) return loadOf(set) > loadOf(best) ? set : best;
    return set.reps > best.reps ? set : best;
  }, first);
}

/** Σ reps × load in kg, bodyweight counting as zero, rounded to 0.1. */
export function volumeLoadKg(sets: SetEntry[]): number {
  const total = sets.reduce((sum, set) => sum + set.reps * loadOf(set), 0);
  return Number(round(total, 0.1).toFixed(1));
}

const totalReps = (sets: SetEntry[]) => sets.reduce((sum, set) => sum + set.reps, 0);

export type Comparison = {
  trend: "better" | "same" | "worse" | "first";
  currentTop: SetEntry;
  previousTop: SetEntry | null;
  currentVolumeKg: number;
  previousVolumeKg: number | null;
};

/**
 * Compares a session of an exercise with the previous one: first the top set (load, then reps),
 * then the volume in kg, then the total reps (which decides between bodyweight sessions).
 */
export function compareWithPrevious(current: SetEntry[], previous: SetEntry[] | null): Comparison {
  const currentTop = topSet(current);
  const currentVolumeKg = volumeLoadKg(current);
  if (previous === null || previous.length === 0) {
    return { trend: "first", currentTop, previousTop: null, currentVolumeKg, previousVolumeKg: null };
  }
  const previousTop = topSet(previous);
  const previousVolumeKg = volumeLoadKg(previous);
  const steps = [
    loadOf(currentTop) - loadOf(previousTop),
    currentTop.reps - previousTop.reps,
    currentVolumeKg - previousVolumeKg,
    totalReps(current) - totalReps(previous),
  ];
  const decisive = steps.find((step) => step !== 0) ?? 0;
  const trend = decisive > 0 ? "better" : decisive < 0 ? "worse" : "same";
  return { trend, currentTop, previousTop, currentVolumeKg, previousVolumeKg };
}

export type Suggestion = { loadKg: number | null; targetReps: number; reason: string };

/**
 * The next load up: the first multiple of the step above the current one, so it lands on a load that
 * exists (24 kg dumbbells with a 2 kg step go to 26, never 26.5; 61 kg with a 5 kg step goes to 65).
 */
export function nextLoadKg(currentKg: number, stepKg: number): number {
  return roundKg((Math.floor(currentKg / stepKg + 1e-9) + 1) * stepKg);
}

/**
 * Double progression. When every set at the working load (the session's heaviest) reaches the top
 * of the rep range, the load goes up and the reps go back to the bottom; otherwise the load stays
 * and the target is one more rep. Without load (bodyweight) only the reps progress. The step is the
 * dumbbell one for a dumbbell exercise (when the criteria have it), otherwise the body part's.
 */
export function suggestNext(input: {
  sets: SetEntry[];
  repRange: { min: number; max: number };
  lowerBody: boolean;
  /** Done with dumbbells: it goes up by the dumbbell step, when the criteria have one. */
  dumbbell?: boolean;
  increments: { upperBodyIncrementKg: number; lowerBodyIncrementKg: number; dumbbellIncrementKg?: number | undefined };
}): Suggestion {
  const { sets, repRange, lowerBody, increments } = input;
  const top = topSet(sets);
  const working = sets.filter((set) => loadOf(set) === loadOf(top));
  const fewest = Math.min(...working.map((set) => set.reps));
  if (top.loadKg === null) {
    return {
      loadKg: null,
      targetReps: fewest + 1,
      reason: `Sin carga: busca ${fewest + 1} repeticiones en cada serie.`,
    };
  }
  if (fewest >= repRange.max) {
    const step =
      input.dumbbell === true && increments.dumbbellIncrementKg !== undefined
        ? increments.dumbbellIncrementKg
        : lowerBody
          ? increments.lowerBodyIncrementKg
          : increments.upperBodyIncrementKg;
    const loadKg = nextLoadKg(top.loadKg, step);
    return {
      loadKg,
      targetReps: repRange.min,
      reason: `Todas las series con ${top.loadKg} kg llegaron a ${repRange.max} repeticiones: sube a ${loadKg} kg y vuelve a ${repRange.min}.`,
    };
  }
  const targetReps = Math.min(fewest + 1, repRange.max);
  return {
    loadKg: top.loadKg,
    targetReps,
    reason: `Mantén ${top.loadKg} kg y busca ${targetReps} repeticiones en cada serie (rango ${repRange.min}–${repRange.max}).`,
  };
}

export type Weekday = (typeof WEEKDAYS)[number];

/**
 * The session that comes today. If any day has a weekday, today's one or rest; if none has, the day
 * after the last one logged, starting over after the last day (or the first if nothing matches).
 */
export function sessionForToday(
  plan: RoutinePlan,
  todayWeekday: Weekday,
  lastRoutineDay: string | null,
): { day: RoutineDay; why: "weekday" | "rotation" } | { day: null; why: "rest" } {
  if (plan.days.some((day) => day.weekday !== undefined)) {
    const day = plan.days.find((d) => d.weekday === todayWeekday);
    return day === undefined ? { day: null, why: "rest" } : { day, why: "weekday" };
  }
  const last = lastRoutineDay === null ? -1 : plan.days.findIndex((d) => exerciseKey(d.name) === exerciseKey(lastRoutineDay));
  const day = plan.days[(last + 1) % plan.days.length] as RoutineDay;
  return { day, why: "rotation" };
}

const DAY_MS = 86_400_000;
const LOCAL_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The week of a routine under way: week 1 is days 0 to 6 since its start, by local calendar days.
 * `activatedAt` is an instant (a Date or an ISO 8601 date-time) or a local date AAAA-MM-DD, such as
 * the `startedOn` of a routine. Never below 1.
 */
export function routineWeek(activatedAt: Date | string, today: Date, timezone: string): number {
  const start =
    typeof activatedAt === "string" && LOCAL_DATE.test(activatedAt) ? activatedAt : localIsoDate(new Date(activatedAt), timezone);
  const days = Math.round((Date.parse(`${localIsoDate(today, timezone)}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / DAY_MS);
  return Math.max(1, Math.floor(days / 7) + 1);
}

/**
 * Why `next` is not a small variation of `active`, in Spanish; empty if it is one. A small variation
 * keeps the same days (names without accents or case, order and weekday), the same sessions per week,
 * the same kind of day (exercises or an activity, and the same activity) and changes at most
 * `maxSwapsPerDay` exercises a day: the larger of the active exercises it drops and the new ones it
 * adds, by catalog key when a catalog is given. Sets, reps, RIR, notes, the progression text and an
 * activity's duration and intensity change freely.
 */
export function variationIssues(
  active: RoutinePlan,
  next: RoutinePlan,
  maxSwapsPerDay: number,
  catalog?: (name: string) => Exercise | null,
): string[] {
  const names = (plan: RoutinePlan) => plan.days.map((day) => exerciseKey(day.name)).join("|");
  if (active.days.length !== next.days.length || names(active) !== names(next)) {
    return [
      `No tiene los mismos días, con el mismo nombre y en el mismo orden (${active.days.map((d) => d.name).join(", ")}).`,
    ];
  }
  const issues: string[] = [];
  if ((active.sessionsPerWeek ?? null) !== (next.sessionsPerWeek ?? null)) {
    issues.push("Cambian las sesiones por semana.");
  }
  const key = (name: string) => (catalog === undefined ? exerciseKey(name) : canonicalKey(name, catalog));
  for (const [i, before] of active.days.entries()) {
    const after = next.days[i] as RoutineDay;
    if (before.weekday !== after.weekday) issues.push(`${before.name}: cambia el día de la semana.`);
    const activity = (day: RoutineDay) => (day.activity === undefined ? null : exerciseKey(day.activity.type));
    if (activity(before) !== activity(after)) issues.push(`${before.name}: cambia el tipo de día o la actividad.`);
    const was = new Set(before.exercises.map((e) => key(e.exercise)));
    const is = new Set(after.exercises.map((e) => key(e.exercise)));
    const changes = Math.max([...was].filter((k) => !is.has(k)).length, [...is].filter((k) => !was.has(k)).length);
    if (changes > maxSwapsPerDay) {
      issues.push(`${before.name}: cambia ${changes} ejercicios y el máximo es ${maxSwapsPerDay} por día.`);
    }
  }
  return issues;
}

/** Whether `next` is a small variation of `active` (see variationIssues). */
export function isSmallVariation(
  active: RoutinePlan,
  next: RoutinePlan,
  maxSwapsPerDay: number,
  catalog?: (name: string) => Exercise | null,
): boolean {
  return variationIssues(active, next, maxSwapsPerDay, catalog).length === 0;
}

const seedSchema = z
  .object({ exercises: z.array(exerciseSchema) })
  .superRefine(({ exercises }, ctx) => {
    const keys = new Set<string>();
    for (const [i, exercise] of exercises.entries()) {
      const own = new Map([exercise.name, ...exercise.aliases].map((value) => [exerciseKey(value), value]));
      for (const [key, value] of own) {
        if (keys.has(key)) ctx.addIssue({ code: "custom", path: ["exercises", i], message: `Nombre o alias repetido: ${value}` });
      }
      for (const key of own.keys()) keys.add(key);
    }
  });

export type ExercisesSeedLoad =
  | { ok: true; exercises: Exercise[] }
  | { ok: false; reason: "missing" | "invalid"; detail: string };

/** Reads the author's exercise catalog. Keys starting with `_` are notes in the template and are ignored. */
export function loadExercisesSeed(path: string): ExercisesSeedLoad {
  if (!existsSync(path)) return { ok: false, reason: "missing", detail: `No existe ${path}` };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, reason: "invalid", detail: `JSON no válido: ${(error as Error).message}` };
  }
  const parsed = seedSchema.safeParse(raw);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`);
    return { ok: false, reason: "invalid", detail: issues.join("; ") };
  }
  return { ok: true, exercises: parsed.data.exercises };
}

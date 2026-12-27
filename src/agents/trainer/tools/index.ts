import { tool } from "ai";
import { z } from "zod";
import type { Criteria } from "../../../domain/criteria.ts";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import {
  activityConflicts,
  checkVolume,
  compareWithPrevious,
  DEFAULT_SECONDS_RANGE,
  exerciseConflicts,
  exerciseKey,
  EXERCISE_KIND_LABELS,
  EXERCISE_KINDS,
  exerciseSchema,
  hasCautions,
  inferActivityDay,
  inferWorkoutDay,
  INTENSITIES,
  INTENSITY_LABELS,
  isLowerBody,
  MOVEMENT_PATTERN_LABELS,
  MOVEMENT_PATTERNS,
  EQUIPMENT,
  EQUIPMENT_LABELS,
  FIXTURE_LABELS,
  FIXTURES,
  MATERIAL_LABELS,
  MATERIALS,
  MAX_REPS,
  MAX_SECONDS,
  missingMaterial,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  routineConflicts,
  routinePlanSchema,
  routineWeek,
  suggestNext,
  topSet,
  trainedDays,
  TRAINING_GOAL_LABELS,
  TRAINING_GOALS,
  variationIssues,
  volumeLoadKg,
  weeklySets,
  type Comparison,
  type Exercise,
  type ExerciseConflict,
  type GroupSets,
  type InjuryRestrictions,
  type Material,
  type MuscleGroup,
  type MuscleGroupSets,
  type RoutineConflict,
  type RoutinePlan,
  type SetEntry,
  type Suggestion,
  type TrainingGoal,
} from "../../../domain/training.ts";
import { bestOneRepMax, ESTIMATE_DAYS, loadForPct, loadForReps } from "../../../domain/loads.ts";
import { METHOD_HOW, METHODS, sessionMinutes } from "../../../domain/training-methods.ts";
import { routineWarnings } from "../../../domain/routine-rules.ts";
import { weekdayOf } from "../../../domain/schedule.ts";
import { onboardingStatus } from "../../../domain/onboarding.ts";
import type { WebSearchSource } from "../../../web/search.ts";
import type { Logger } from "../../../logger.ts";
import type { ExercisesRepo, StoredExercise } from "../../../storage/repos/exercises-repo.ts";
import type { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import type { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import type { PlansRepo, StoredPlan } from "../../../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { SetInput, WorkoutsRepo } from "../../../storage/repos/workouts-repo.ts";
import type { ToolResult } from "../../shared/types.ts";

export type TrainerToolDeps = {
  /** Web search, null without a key: required so that the app cannot forget to connect it. */
  webSearch: WebSearchSource | null;
  profiles: ProfileRepo;
  goalPhases: GoalPhasesRepo;
  goals: GoalsRepo;
  plans: PlansRepo;
  exercises: ExercisesRepo;
  workouts: WorkoutsRepo;
  injuries: InjuriesRepo;
  /** null while config/criteria.json is missing or invalid. */
  criteria: Criteria | null;
  logger: Logger;
  timezone: string;
  now: () => Date;
  /** The user accepted a generic routine although the interview is not complete. Per request. */
  generic?: boolean;
};

/**
 * What a stored routine holds: the routine, the phase it was made for, whether it is generic (made
 * before the interview was complete, with the user's yes), and the weekly sets by main muscle group
 * that the code counted when saving it, with the groups below the author's minimum.
 *
 * A routine belongs to a series: a new routine and the small variations made of it afterwards. Its
 * weeks count from the start of the series. `startedOn` is that start as a local date (AAAA-MM-DD),
 * written only in a variation, copied from the active routine; null in a new routine, whose series
 * starts on the local date of its own activation (`activatedAt`), unknown while it is a draft. So
 * activating and versioning do not change. Routines saved before durations existed have neither
 * field: they count from their activation, with the default duration of the criteria.
 */
export type StoredRoutinePlan = {
  plan: RoutinePlan;
  phase: string;
  generic: boolean;
  weeklySets: MuscleGroupSets;
  lowVolume: GroupSets[];
  /** Weeks the routine lasts, inside training.routineDurationWeeks. A variation keeps the active one's. */
  durationWeeks?: number;
  startedOn?: string | null;
  /** What it is for and what it was made with. Routines saved before have neither. */
  goal?: TrainingGoal;
  availableEquipment?: Material[];
  /** What the code's review had to say about it (domain/routine-rules.ts). */
  warnings?: string[];
};

export type RoutineProgress = { startedOn: string; week: number; durationWeeks: number | null };

/**
 * Where an active routine is, by code: the start of its series, the week under way (week 1 is days 0
 * to 6) and its length in weeks (the default of the criteria for an older routine, or null without
 * them). null if the plan was never activated.
 */
export function routineProgress(active: StoredPlan, timezone: string, now: Date, criteria: Criteria | null): RoutineProgress | null {
  if (active.activatedAt === null) return null;
  const content = active.content as StoredRoutinePlan;
  const startedOn = content.startedOn ?? localIsoDate(new Date(active.activatedAt), timezone);
  return {
    startedOn,
    week: routineWeek(startedOn, now, timezone),
    durationWeeks: content.durationWeeks ?? criteria?.training?.routineDurationWeeks.default ?? null,
  };
}

const MISSING_CRITERIA =
  "Faltan los criterios profesionales (config/criteria.json): no puedo validar el volumen de la rutina. Díselo a quien te lo ha pedido.";

const MISSING_TRAINING_CRITERIA =
  "Faltan los criterios de entrenamiento (sección training de config/criteria.json): no puedo validar el " +
  "volumen de la rutina. Díselo a quien te lo ha pedido.";

/** The author's training criteria, or null while criteria.json is missing or has no training section. */
type TrainingCriteria = NonNullable<Criteria["training"]>;
const trainingCriteria = (deps: TrainerToolDeps): TrainingCriteria | null => deps.criteria?.training ?? null;

/**
 * What the tools report to the agent, from code: the routine draft saved, and that the answer touched
 * an injury (a warning or a rejection because of one), so the reply carries the health notice.
 */
export type TrainerToolHooks = { onDraftSaved?: (planId: number) => void; onInjuryRelated?: () => void };

function logged<R extends { ok: boolean }>(deps: TrainerToolDeps, name: string, result: R, extra: object = {}): R {
  deps.logger.info("tool_called", { tool: name, ok: result.ok, ...extra });
  return result;
}

function failed(deps: TrainerToolDeps, name: string, error: unknown, message: string) {
  deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
  return { ok: false as const, error: message };
}

const issuesOf = (error: z.ZodError) => error.issues.map((i) => `${i.path.join(".") || "entrada"}: ${i.message}`).join("; ");

const today = (deps: TrainerToolDeps) => localIsoDate(deps.now(), deps.timezone);

/** AAAA-MM-DD minus whole days, as calendar arithmetic (no time zone involved). */
function daysBefore(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}

/** The date of a log: the one given, or today in the user's time zone. A future date is an error. */
function logDate(deps: TrainerToolDeps, date: string | undefined): ToolResult<{ date: string }> {
  const local = today(deps);
  if (date === undefined) return { ok: true, date: local };
  if (date > local) return { ok: false, error: `La fecha ${date} es futura (hoy es ${local}): solo se registra lo ya hecho.` };
  return { ok: true, date };
}

const catalogOf = (deps: TrainerToolDeps) => (name: string): Exercise | null => deps.exercises.byKey(name);

const activeInjuries = (deps: TrainerToolDeps): InjuryRestrictions[] =>
  deps.injuries.listActive().map(({ id, zone, restrictions }) => ({ id, zone, restrictions }));

/** An exercise as the model reads it: groups and patterns in Spanish. */
const exerciseView = (exercise: Exercise) => ({
  name: exercise.name,
  aliases: exercise.aliases,
  muscleGroup: MUSCLE_GROUP_LABELS[exercise.muscleGroup],
  secondaryGroups: exercise.secondaryGroups.map((g) => MUSCLE_GROUP_LABELS[g]),
  patterns: exercise.patterns.map((p) => MOVEMENT_PATTERN_LABELS[p]),
  ...(exercise.equipment === undefined ? {} : { equipment: EQUIPMENT_LABELS[exercise.equipment] }),
  ...(exercise.needs === undefined ? {} : { needs: exercise.needs.map((n) => FIXTURE_LABELS[n]) }),
  ...(exercise.measure === "seconds" ? { unit: "seconds" as const } : {}),
  ...(exercise.explosive === true ? { explosive: true } : {}),
  ...(exercise.kind === undefined ? {} : { kind: EXERCISE_KIND_LABELS[exercise.kind] }),
  ...(exercise.family === undefined ? {} : { variant: `${exercise.family}, nivel ${exercise.level}` }),
});

/**
 * What can be done with a material, by main muscle group. An exercise an active injury rules out does not
 * come: only how many they were.
 */
export function listExercises(deps: TrainerToolDeps, input: unknown) {
  const parsed = z
    .object({ availableEquipment: z.array(z.enum(MATERIALS)), muscleGroup: z.enum(MUSCLE_GROUPS).optional(), explosive: z.boolean().optional(), kind: z.enum(["strength", ...EXERCISE_KINDS]).default("strength") })
    .safeParse(input);
  if (!parsed.success) return logged(deps, "list_exercises", { ok: false, error: issuesOf(parsed.error) });
  try {
    const { availableEquipment, muscleGroup, explosive, kind } = parsed.data;
    const doable = deps.exercises
      .all()
      .filter((e) => (e.kind ?? "strength") === kind)
      .filter((e) => muscleGroup === undefined || e.muscleGroup === muscleGroup)
      .filter((e) => explosive !== true || e.explosive === true)
      .filter((e) => missingMaterial(e, availableEquipment).length === 0);
    const injuries = activeInjuries(deps);
    const allowed = doable.filter((e) => exerciseConflicts(e, injuries).length === 0);
    const groups = MUSCLE_GROUPS.map((group) => ({
      group: MUSCLE_GROUP_LABELS[group],
      // One line per exercise: the whole catalog has to fit in the context.
      exercises: allowed
        .filter((e) => e.muscleGroup === group)
        .map((e) => {
          const { name, equipment, needs = [], secondaryGroups, variant, unit, explosive: fast } = exerciseView(e);
          const extra = [
            ...(equipment === undefined ? [] : [[equipment, ...needs].join(" + ")]),
            ...(secondaryGroups.length === 0 ? [] : [`también ${secondaryGroups.join(", ")}`]),
            ...(variant === undefined ? [] : [variant]),
            ...(unit === undefined ? [] : ["en segundos"]),
            ...(fast === undefined ? [] : ["explosivo"]),
          ];
          return extra.length === 0 ? name : `${name} (${extra.join("; ")})`;
        }),
    })).filter(({ exercises }) => exercises.length > 0);
    return logged(deps, "list_exercises", { ok: true as const, groups, excludedByInjury: doable.length - allowed.length });
  } catch (error) {
    return failed(deps, "list_exercises", error, "No se pudo leer el catálogo.");
  }
}

type Unknown = { exercise: string; candidates: string[] };

const unknownOf = (deps: TrainerToolDeps, name: string): Unknown => ({
  exercise: name,
  candidates: deps.exercises.search(name).candidates.map((e) => e.name),
});

const unknownError = (unknown: Unknown[]) =>
  `No encuentro en el catálogo: ${unknown
    .map((u) => (u.candidates.length > 0 ? `«${u.exercise}» (¿${u.candidates.join(", ")}?)` : `«${u.exercise}» (sin candidatos)`))
    .join("; ")}. No he guardado nada. Si es uno de los candidatos, usa su nombre; si hay duda, di qué hay que preguntar; ` +
  "si es un ejercicio nuevo y está claro cuál es, añádelo con add_exercise.";

export function findExercise(deps: TrainerToolDeps, input: unknown) {
  const parsed = z.object({ name: z.string().trim().min(1).max(80) }).safeParse(input);
  if (!parsed.success) return logged(deps, "find_exercise", { ok: false, error: issuesOf(parsed.error) });
  try {
    const { exact, candidates } = deps.exercises.search(parsed.data.name);
    return logged(deps, "find_exercise", {
      ok: true as const,
      exact: exact === null ? null : exerciseView(exact),
      candidates: candidates.map(exerciseView),
    });
  } catch (error) {
    return failed(deps, "find_exercise", error, "No se pudo buscar el ejercicio.");
  }
}

export function addExercise(deps: TrainerToolDeps, input: unknown) {
  const parsed = exerciseSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "add_exercise", { ok: false, error: `Ejercicio no válido. ${issuesOf(parsed.error)}` });
  try {
    const exercise = parsed.data;
    const taken = [exercise.name, ...exercise.aliases]
      .map((value) => deps.exercises.byKey(value))
      .find((e): e is StoredExercise => e !== null);
    if (taken !== undefined) {
      return logged(deps, "add_exercise", {
        ok: false,
        error: `Ya existe «${taken.name}» con ese nombre o alias: usa ese.`,
      });
    }
    const stored = deps.exercises.add(exercise, deps.now());
    return logged(deps, "add_exercise", { ok: true as const, exercise: { ...exerciseView(stored), origin: stored.origin } });
  } catch (error) {
    return failed(deps, "add_exercise", error, "No se pudo guardar el ejercicio.");
  }
}

const entriesSchema = z
  .array(
    z
      .object({
        exercise: z.string().trim().min(1).max(80),
        sets: z.number().int().min(1).max(10).default(1),
        reps: z.number().int().min(1).max(MAX_SECONDS),
        loadKg: z.number().min(0).max(500).optional(),
        rir: z.number().min(0).max(10).optional(),
      })
      .strict(),
  )
  .min(1)
  .max(40);

const logWorkoutSchema = z
  .object({
    date: existingIsoDate.optional(),
    routineDay: z.string().trim().min(1).max(60).optional(),
    notes: z.string().trim().max(500).optional(),
    perceivedEffort: z.number().int().min(1).max(10).optional(),
    durationMin: z.number().int().min(1).max(600).optional(),
    entries: entriesSchema,
  })
  .strict();
const correctWorkoutSchema = logWorkoutSchema.partial().extend({ sessionId: z.number().int() }).strict();

/** Most reps of a logged set; one in seconds may go up to MAX_SECONDS. */
const MAX_LOGGED_REPS = 100;

type RepRange = { min: number; max: number; from: "routine" | "default" };

/**
 * The rep range of the exercise in the active routine: that of the day it was done on or, failing that,
 * of the first day that has it. Out of the routine, the default of the criteria.
 */
function repRangeFor(deps: TrainerToolDeps, exercise: StoredExercise, routineDay: string | null, criteria: TrainingCriteria): RepRange {
  const days = activeRoutinePlan(deps)?.days ?? [];
  const own = days.filter((day) => routineDay !== null && exerciseKey(day.name) === exerciseKey(routineDay));
  for (const entry of [...own, ...days].flatMap((day) => day.exercises)) {
    if (deps.exercises.byKey(entry.exercise)?.id === exercise.id) return { min: entry.repMin, max: entry.repMax, from: "routine" };
  }
  const { min, max } = exercise.measure === "seconds" ? DEFAULT_SECONDS_RANGE : criteria.progression.defaultRepRange;
  return { min, max, from: "default" };
}

/** The next variant the user can do: no injury against it and, if the routine says so, with its material. */
function nextVariant(deps: TrainerToolDeps, exercise: StoredExercise, injuries: InjuryRestrictions[]): string | undefined {
  const active = deps.plans.getActive("training");
  const available = active === null ? undefined : (active.content as StoredRoutinePlan).availableEquipment;
  // Without knowing the material, a variant that needs the same as this one.
  const fits = (e: StoredExercise) =>
    available === undefined
      ? e.equipment === exercise.equipment && (e.needs ?? []).every((need) => exercise.needs?.includes(need))
      : missingMaterial(e, available).length === 0;
  return deps.exercises
    .harderVariants(exercise)
    .find((e) => fits(e) && (e.measure ?? "reps") === (exercise.measure ?? "reps") && exerciseConflicts(e, injuries).length === 0)?.name;
}

const activeRoutinePlan = (deps: TrainerToolDeps): RoutinePlan | null => {
  const active = deps.plans.getActive("training");
  return active === null ? null : (active.content as StoredRoutinePlan).plan;
};

/**
 * The routine day of a log, so the rotation of /entreno recognizes it: the one given, as named in the
 * active routine; without one, the day `infer` deduces from the active routine (or none).
 */
function routineDayName(deps: TrainerToolDeps, name: string | undefined, infer: (plan: RoutinePlan) => string | null): string | null {
  const plan = activeRoutinePlan(deps);
  if (name === undefined) return plan === null ? null : infer(plan);
  const day = plan?.days.find((d) => exerciseKey(d.name) === exerciseKey(name));
  return day?.name ?? name;
}

const injuryWarning = (name: string, conflict: ExerciseConflict) =>
  `${name} choca con la lesión activa de ${conflict.zone} (id ${conflict.injuryId}): ${conflict.reasons.join("; ")}.`;

export type LoggedExercise = {
  exercise: string;
  sets: number;
  /** Its reps are seconds. */
  unit?: "seconds";
  previousDate: string | null;
  comparison: Comparison;
  repRange: RepRange | null;
  suggestion: Suggestion | null;
};

type ExerciseSets = { exercise: StoredExercise; sets: SetEntry[] };

/**
 * The entries with their exercise of the catalog, together by exercise in the order the user first named
 * it. All or nothing: an exercise not in the catalog gives an error with candidates.
 */
function resolveEntries(
  deps: TrainerToolDeps,
  entries: z.output<typeof entriesSchema>,
): { ok: true; blocks: ExerciseSets[] } | { ok: false; error: string; unknown?: Unknown[] } {
  const byExercise = new Map<number, ExerciseSets>();
  const unknown: Unknown[] = [];
  for (const entry of entries) {
    const exercise = deps.exercises.byKey(entry.exercise);
    if (exercise === null) {
      unknown.push(unknownOf(deps, entry.exercise));
      continue;
    }
    const seconds = exercise.measure === "seconds";
    if (!seconds && entry.reps > MAX_LOGGED_REPS) {
      return { ok: false, error: `${exercise.name}: ${entry.reps} repeticiones por serie son demasiadas (máximo ${MAX_LOGGED_REPS}). No he guardado nada.` };
    }
    const block = byExercise.get(exercise.id) ?? { exercise, sets: [] };
    // A load of 0 kg is bodyweight.
    const loadKg = entry.loadKg === undefined || entry.loadKg === 0 ? null : entry.loadKg;
    for (let i = 0; i < entry.sets; i += 1) {
      block.sets.push({ reps: entry.reps, loadKg, rir: entry.rir ?? null, ...(seconds ? { unit: "seconds" as const } : {}) });
    }
    byExercise.set(exercise.id, block);
  }
  if (unknown.length > 0) return { ok: false, error: unknownError(unknown), unknown };
  return { ok: true, blocks: [...byExercise.values()] };
}

const setInputs = (blocks: ExerciseSets[]): SetInput[] =>
  blocks.flatMap(({ exercise, sets }) =>
    sets.map((set, i) => ({ exerciseId: exercise.id, setNumber: i + 1, reps: set.reps, loadKg: set.loadKg, rir: set.rir ?? null })),
  );

const inferDay = (deps: TrainerToolDeps, blocks: ExerciseSets[], date: string) => (plan: RoutinePlan) =>
  inferWorkoutDay(plan, blocks.map(({ exercise }) => exercise.name), catalogOf(deps), weekdayOf(date));

/** By code, for each exercise of a session: the comparison with its previous one, the next step and the injuries it clashes with. */
function reviewSession(deps: TrainerToolDeps, sessionId: number, routineDay: string | null, blocks: ExerciseSets[], hooks: TrainerToolHooks) {
  const injuries = activeInjuries(deps);
  const criteria = trainingCriteria(deps);
  const warnings: string[] = [];
  const exercises = blocks.map(({ exercise, sets }): LoggedExercise => {
    const previous = deps.workouts.previousSetsFor(exercise.id, sessionId);
    const repRange = criteria === null ? null : repRangeFor(deps, exercise, routineDay, criteria);
    const seconds = exercise.measure === "seconds";
    const suggestion =
      // Flexibility has no next load: holding longer and longer gives nothing.
      criteria === null || repRange === null || exercise.kind !== undefined
        ? null
        : suggestNext({
            sets,
            repRange,
            lowerBody: isLowerBody(exercise.muscleGroup),
            dumbbell: exercise.equipment === "dumbbell",
            seconds,
            nextExercise: nextVariant(deps, exercise, injuries),
            increments: criteria.progression,
          });
    for (const conflict of exerciseConflicts(exercise, injuries)) warnings.push(injuryWarning(exercise.name, conflict));
    return {
      exercise: exercise.name,
      sets: sets.length,
      ...(seconds ? { unit: "seconds" as const } : {}),
      previousDate: previous?.date ?? null,
      comparison: compareWithPrevious(sets, previous === null ? null : previous.sets.map((set) => (seconds ? { ...set, unit: "seconds" as const } : set))),
      repRange,
      suggestion,
    };
  });
  if (warnings.length > 0) hooks.onInjuryRelated?.();
  return { exercises, warnings };
}

/**
 * Saves a strength session: each entry with `sets: N` becomes N equal sets. All or nothing: an
 * exercise not in the catalog saves nothing and returns candidates. Then, by code, the comparison
 * with the previous session of each exercise and the double-progression suggestion.
 */
export function logWorkout(deps: TrainerToolDeps, input: unknown, hooks: TrainerToolHooks = {}) {
  const parsed = logWorkoutSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "log_workout", { ok: false, error: `Registro no válido. ${issuesOf(parsed.error)}` });
  try {
    const date = logDate(deps, parsed.data.date);
    if (!date.ok) return logged(deps, "log_workout", date, { reason: "future_date" });
    const resolved = resolveEntries(deps, parsed.data.entries);
    if (!resolved.ok) return logged(deps, "log_workout", resolved, { reason: "entries" });
    const { blocks } = resolved;
    const routineDay = routineDayName(deps, parsed.data.routineDay, inferDay(deps, blocks, date.date));
    const { notes = null, perceivedEffort = null, durationMin = null } = parsed.data;
    const sessionId = deps.workouts.logSession({ date: date.date, routineDay, notes, perceivedEffort, durationMin, sets: setInputs(blocks) }, deps.now());
    return logged(deps, "log_workout", { ok: true as const, sessionId, date: date.date, routineDay, ...reviewSession(deps, sessionId, routineDay, blocks, hooks) });
  } catch (error) {
    return failed(deps, "log_workout", error, "No se pudo guardar el entreno.");
  }
}

/** Corrects a logged session in place: only what is given changes, and `entries` replaces every set. */
export function correctWorkout(deps: TrainerToolDeps, input: unknown, hooks: TrainerToolHooks = {}) {
  const parsed = correctWorkoutSchema.safeParse(input);
  if (!parsed.success) return logged(deps, "correct_workout", { ok: false, error: `Corrección no válida. ${issuesOf(parsed.error)}` });
  try {
    const { sessionId, entries, notes, perceivedEffort } = parsed.data;
    const before = deps.workouts.session(sessionId);
    if (before === null) return logged(deps, "correct_workout", { ok: false, error: NO_LOG });
    const date = logDate(deps, parsed.data.date ?? before.date);
    if (!date.ok) return logged(deps, "correct_workout", date, { reason: "future_date" });
    const resolved = resolveEntries(
      deps,
      entries ??
        before.sets.map(({ exercise, reps, loadKg, rir }) => ({
          exercise,
          sets: 1,
          reps,
          ...(loadKg === null ? {} : { loadKg }),
          ...(rir === null ? {} : { rir }),
        })),
    );
    if (!resolved.ok) return logged(deps, "correct_workout", resolved, { reason: "entries" });
    const { blocks } = resolved;
    const routineDay =
      parsed.data.routineDay === undefined && before.routineDay !== null
        ? before.routineDay
        : routineDayName(deps, parsed.data.routineDay, inferDay(deps, blocks, date.date));
    deps.workouts.replaceSession(sessionId, {
      date: date.date,
      routineDay,
      notes: notes ?? before.notes,
      perceivedEffort: perceivedEffort ?? before.perceivedEffort,
      durationMin: parsed.data.durationMin ?? before.durationMin,
      sets: setInputs(blocks),
    });
    return logged(deps, "correct_workout", { ok: true as const, sessionId, date: date.date, routineDay, ...reviewSession(deps, sessionId, routineDay, blocks, hooks) });
  } catch (error) {
    return failed(deps, "correct_workout", error, "No se pudo corregir el entreno.");
  }
}

const NO_LOG = "No hay ningún registro con ese id: míralo en get_workout_history.";

const logActivitySchema = z
  .object({
    date: existingIsoDate.optional(),
    type: z.string().trim().min(1).max(60),
    durationMin: z.number().int().min(1).max(600),
    intensity: z.enum(INTENSITIES),
    routineDay: z.string().trim().min(1).max(60).optional(),
    patterns: z.array(z.enum(MOVEMENT_PATTERNS)).max(8).optional(),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

/**
 * Saves a session that is not sets and reps: martial arts, cardio, a match… Never rejected for an
 * injury (it is done): its patterns that clash with an active injury come back as warnings.
 */
export function logActivity(deps: TrainerToolDeps, input: unknown, hooks: TrainerToolHooks = {}) {
  const parsed = logActivitySchema.safeParse(input);
  if (!parsed.success) return logged(deps, "log_activity", { ok: false, error: `Actividad no válida. ${issuesOf(parsed.error)}` });
  try {
    const date = logDate(deps, parsed.data.date);
    if (!date.ok) return logged(deps, "log_activity", date, { reason: "future_date" });
    const { type, durationMin, intensity, patterns } = parsed.data;
    const routineDay = routineDayName(deps, parsed.data.routineDay, (plan) => inferActivityDay(plan, type));
    const activityId = deps.workouts.logActivity(
      { date: date.date, type, durationMin, intensity, routineDay, notes: parsed.data.notes ?? null },
      deps.now(),
    );
    const warnings = activityConflicts({ type, patterns }, activeInjuries(deps)).map((conflict) => injuryWarning(type, conflict));
    if (warnings.length > 0) hooks.onInjuryRelated?.();
    return logged(deps, "log_activity", { ok: true as const, activityId, date: date.date, routineDay, warnings });
  } catch (error) {
    return failed(deps, "log_activity", error, "No se pudo guardar la actividad.");
  }
}

/** Corrects a logged activity in place: only what is given changes. */
export function correctActivity(deps: TrainerToolDeps, input: unknown, hooks: TrainerToolHooks = {}) {
  const parsed = logActivitySchema.partial().extend({ activityId: z.number().int() }).strict().safeParse(input);
  if (!parsed.success) return logged(deps, "correct_activity", { ok: false, error: `Corrección no válida. ${issuesOf(parsed.error)}` });
  try {
    const { activityId, patterns, ...changes } = parsed.data;
    const before = deps.workouts.activity(activityId);
    if (before === null) return logged(deps, "correct_activity", { ok: false, error: NO_LOG });
    const date = logDate(deps, changes.date ?? before.date);
    if (!date.ok) return logged(deps, "correct_activity", date, { reason: "future_date" });
    const type = changes.type ?? before.type;
    const routineDay =
      changes.routineDay === undefined && changes.type === undefined
        ? before.routineDay
        : routineDayName(deps, changes.routineDay, (plan) => inferActivityDay(plan, type));
    deps.workouts.replaceActivity(activityId, {
      date: date.date,
      type,
      durationMin: changes.durationMin ?? before.durationMin,
      intensity: changes.intensity ?? before.intensity,
      notes: changes.notes ?? before.notes,
      routineDay,
    });
    const warnings = activityConflicts({ type, patterns }, activeInjuries(deps)).map((conflict) => injuryWarning(type, conflict));
    if (warnings.length > 0) hooks.onInjuryRelated?.();
    return logged(deps, "correct_activity", { ok: true as const, activity: deps.workouts.activity(activityId), warnings });
  } catch (error) {
    return failed(deps, "correct_activity", error, "No se pudo corregir la actividad.");
  }
}

/** Deletes one log for good. */
export function deleteLog(deps: TrainerToolDeps, input: unknown) {
  const parsed = z.object({ kind: z.enum(["workout", "activity"]), id: z.number().int() }).strict().safeParse(input);
  if (!parsed.success) return logged(deps, "delete_log", { ok: false, error: issuesOf(parsed.error) });
  try {
    const { kind, id } = parsed.data;
    const deleted = kind === "workout" ? deps.workouts.deleteSession(id) : deps.workouts.deleteActivity(id);
    return logged(deps, "delete_log", deleted ? { ok: true as const, deleted: id } : { ok: false as const, error: NO_LOG });
  } catch (error) {
    return failed(deps, "delete_log", error, "No se pudo borrar el registro.");
  }
}

export function getWorkoutHistory(deps: TrainerToolDeps, input: unknown) {
  const parsed = z.object({ days: z.number().int().min(1).max(90).default(14) }).safeParse(input ?? {});
  if (!parsed.success) return logged(deps, "get_workout_history", { ok: false, error: issuesOf(parsed.error) });
  try {
    const fromDate = daysBefore(today(deps), parsed.data.days);
    const sessions = deps.workouts.sessions({ fromDate });
    const activities = deps.workouts.activities({ fromDate });
    // Totals by code, so the model never counts: sets by main muscle group of the period.
    const byGroup: MuscleGroupSets = {};
    for (const set of sessions.flatMap((session) => session.sets)) {
      const exercise = deps.exercises.byKey(set.exercise);
      const group: MuscleGroup | undefined = exercise?.kind === undefined ? exercise?.muscleGroup : undefined;
      if (group !== undefined) byGroup[group] = (byGroup[group] ?? 0) + 1;
    }
    return logged(deps, "get_workout_history", {
      ok: true as const,
      fromDate,
      sessions: sessions.map((session) => ({ ...session, totalSets: session.sets.length, volumeKg: volumeLoadKg(session.sets) })),
      activities: activities.map((a) => ({ ...a, intensityLabel: INTENSITY_LABELS[a.intensity] })),
      totals: {
        // A workout told in several messages is one.
        sessions: trainedDays(sessions),
        activities: activities.length,
        setsByMuscleGroup: MUSCLE_GROUPS.filter((g) => (byGroup[g] ?? 0) > 0).map((group) => groupView({ group, sets: byGroup[group] ?? 0 })),
      },
    });
  } catch (error) {
    return failed(deps, "get_workout_history", error, "No se pudo leer el historial.");
  }
}

export function getExerciseProgress(deps: TrainerToolDeps, input: unknown) {
  const parsed = z.object({ exercise: z.string().trim().min(1).max(80), limit: z.number().int().min(1).max(20).default(8) }).safeParse(input);
  if (!parsed.success) return logged(deps, "get_exercise_progress", { ok: false, error: issuesOf(parsed.error) });
  try {
    const exercise = deps.exercises.byKey(parsed.data.exercise);
    if (exercise === null) {
      const unknown = [unknownOf(deps, parsed.data.exercise)];
      return logged(deps, "get_exercise_progress", { ok: false, error: unknownError(unknown), unknown });
    }
    const sessions = deps.workouts.exerciseProgress(exercise.id, parsed.data.limit).map(({ date, sets }) => ({
      date,
      sets: sets.length,
      topSet: topSet(sets),
      volumeKg: volumeLoadKg(sets),
    }));
    return logged(deps, "get_exercise_progress", { ok: true as const, exercise: exercise.name, sessions });
  } catch (error) {
    return failed(deps, "get_exercise_progress", error, "No se pudo leer la evolución del ejercicio.");
  }
}

/** The multiple of kg the loads of an exercise come in. */
const loadStep = (exercise: Exercise, { progression }: TrainingCriteria) =>
  exercise.equipment === "dumbbell" ? (progression.dumbbellIncrementKg ?? progression.upperBodyIncrementKg) : progression.upperBodyIncrementKg;

/** The maximum the recent logs suggest, or null. */
const recentOneRepMax = (deps: TrainerToolDeps, exercise: StoredExercise) => {
  const since = daysBefore(today(deps), ESTIMATE_DAYS);
  return bestOneRepMax(exercise, deps.workouts.exerciseProgress(exercise.id, 60).filter(({ date }) => date >= since).flatMap(({ sets }) => sets));
};

/** The estimated maximum of an exercise and, if asked, the load for a percentage or for some reps. */
export function estimateLoads(deps: TrainerToolDeps, input: unknown) {
  const parsed = z
    .object({
      exercise: z.string().trim().min(1).max(80),
      oneRepMaxKg: z.number().positive().max(500).optional(),
      pct: z.number().min(30).max(100).optional(),
      reps: z.number().int().min(1).max(20).optional(),
      rir: z.number().min(0).max(5).default(0),
    })
    .safeParse(input);
  if (!parsed.success) return logged(deps, "estimate_loads", { ok: false as const, error: issuesOf(parsed.error) });
  try {
    const criteria = trainingCriteria(deps);
    if (criteria === null) return logged(deps, "estimate_loads", { ok: false as const, error: MISSING_TRAINING_CRITERIA });
    const { pct, reps, rir } = parsed.data;
    const exercise = deps.exercises.byKey(parsed.data.exercise);
    if (exercise === null) return logged(deps, "estimate_loads", { ok: false as const, error: unknownError([unknownOf(deps, parsed.data.exercise)]) });
    const oneRepMaxKg = parsed.data.oneRepMaxKg ?? recentOneRepMax(deps, exercise);
    if (oneRepMaxKg === null) {
      return logged(deps, "estimate_loads", {
        ok: false as const,
        error: `No hay series recientes con carga, de 12 repeticiones o menos, para estimar el máximo de ${exercise.name}. No des una cifra: que empiece con una carga cómoda y la registre.`,
      });
    }
    const step = loadStep(exercise, criteria);
    const loadKg = pct !== undefined ? loadForPct(oneRepMaxKg, pct, step) : reps !== undefined ? loadForReps(oneRepMaxKg, reps, rir, step) : null;
    return logged(deps, "estimate_loads", { ok: true as const, exercise: exercise.name, oneRepMaxKg, estimated: parsed.data.oneRepMaxKg === undefined, loadKg });
  } catch (error) {
    return failed(deps, "estimate_loads", error, "No se pudo estimar la carga.");
  }
}

const planView = (plan: StoredPlan | null) =>
  plan === null ? null : { id: plan.id, version: plan.version, reason: plan.reason, createdAt: plan.createdAt, content: plan.content };

export function getActiveRoutine(deps: TrainerToolDeps) {
  try {
    const draft = deps.plans.getLatestDraft("training");
    const active = deps.plans.getActive("training");
    const pending = draft !== null && (active === null || draft.version > active.version) ? draft : null;
    return logged(deps, "get_active_plan", { ok: true as const, active: planView(active), draft: planView(pending) });
  } catch (error) {
    return failed(deps, "get_active_plan", error, "No se pudo leer la rutina.");
  }
}

const groupView = ({ group, sets }: GroupSets) => ({ group: MUSCLE_GROUP_LABELS[group], sets });

export type SaveRoutineResult =
  | {
      ok: true;
      planId: number;
      version: number;
      generic: boolean;
      weeklySets: { group: string; sets: number }[];
      lowVolume: { group: string; sets: number; min: number }[];
      volumeRange: { min: number; max: number };
      /** new: a routine of its own, counted from its activation; variation: a small variation of the active one. */
      kind: "new" | "variation";
      durationWeeks: number;
      /** The start of the series of a variation; null in a new routine. */
      startedOn: string | null;
      /** Roughly how long each day of exercises takes. */
      sessionMinutes: { day: string; minutes: number }[];
      /** The code's review of the routine: to fix or to explain. */
      warnings: string[];
    }
  | {
      ok: false;
      error: string;
      unknown?: string[];
      conflicts?: RoutineConflict[];
      tooHigh?: { group: string; sets: number }[];
    };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Checks a routine with code and stores it as a new draft version: schema, interview, author's
 * criteria, its duration in weeks (inside training.routineDurationWeeks; the default without one),
 * exercises in the catalog, the duration of the active routine, active injuries (their restrictions
 * apply even while pending confirmation) and weekly sets by main muscle group (above the maximum is
 * rejected; trained groups below the minimum are accepted with a note).
 *
 * A small variation of the active routine (same phase, not generic) continues its series: it keeps its
 * duration and its start. Anything else is a new routine, and before the minimum duration it is only
 * accepted if the active one clashes with an active injury; a change of phase or a generic active
 * routine never get here as a variation, so they are accepted too.
 *
 * With `availableEquipment`, an exercise that needs anything else is rejected. What the routine lacks for
 * its goal or for a balanced week comes back as `warnings` and never rejects it.
 */
export function saveRoutine(
  deps: TrainerToolDeps,
  input: { plan: unknown; reason: unknown; durationWeeks?: unknown; goal?: unknown; availableEquipment?: unknown; maxSessionMinutes?: unknown },
  hooks: TrainerToolHooks = {},
): SaveRoutineResult {
  const log = (result: SaveRoutineResult, reason?: string) => {
    deps.logger.info("tool_called", { tool: "save_plan", ok: result.ok, ...(reason ? { reason } : {}) });
    return result;
  };
  const parsed = routinePlanSchema.safeParse(input.plan);
  if (!parsed.success) return log({ ok: false, error: `Rutina no válida. ${issuesOf(parsed.error)}` }, "invalid_input");
  const setup = z
    .object({ goal: z.enum(TRAINING_GOALS).optional(), availableEquipment: z.array(z.enum(MATERIALS)).optional(), maxSessionMinutes: z.number().min(10).max(300).optional() })
    .safeParse({ goal: input.goal, availableEquipment: input.availableEquipment, maxSessionMinutes: input.maxSessionMinutes });
  if (!setup.success) return log({ ok: false, error: `Rutina no válida. ${issuesOf(setup.error)}` }, "invalid_input");
  const { goal, availableEquipment, maxSessionMinutes } = setup.data;
  if (hasCautions(parsed.data)) {
    return log(
      {
        ok: false,
        error:
          "Rutina no válida: caution lo escribe solo el código, tras la revisión del fisioterapeuta. Quita caution de los " +
          "ejercicios y de las actividades y vuelve a guardar.",
      },
      "caution",
    );
  }
  const reason = typeof input.reason === "string" && input.reason.trim() !== "" ? input.reason.trim() : "Sin motivo";
  try {
    const phases = deps.goalPhases.get();
    const status = onboardingStatus({
      profile: deps.profiles.get(),
      phases,
      goals: deps.goals.listCurrent(),
      criteriaAvailable: deps.criteria !== null,
    });
    if (!status.complete && deps.generic !== true) {
      return log(
        {
          ok: false,
          error:
            `La entrevista con el usuario no está completa (falta: ${status.missing.join("; ")}). No guardes la rutina: ` +
            "hay que preguntar al usuario si quiere una rutina genérica mientras tanto.",
        },
        "onboarding",
      );
    }
    if (deps.criteria === null) return log({ ok: false, error: MISSING_CRITERIA }, "criteria");
    const criteria = trainingCriteria(deps);
    if (criteria === null) return log({ ok: false, error: MISSING_TRAINING_CRITERIA }, "training_criteria");
    const duration = criteria.routineDurationWeeks;
    const requested = input.durationWeeks ?? duration.default;
    if (typeof requested !== "number" || !Number.isInteger(requested) || requested < duration.min || requested > duration.max) {
      return log(
        {
          ok: false,
          error:
            `La duración de la rutina tiene que ser un número entero entre ${duration.min} y ${duration.max} semanas ` +
            `(por defecto, ${duration.default}). Elige una dentro del rango en durationWeeks y vuelve a guardar.`,
        },
        "duration_weeks",
      );
    }
    const plan = parsed.data;
    const catalog = catalogOf(deps);
    const counted = weeklySets(plan, catalog);
    if (counted.unknown.length > 0) {
      return log(
        {
          ok: false,
          error:
            `Ejercicios que no están en el catálogo: ${counted.unknown.join(", ")}. Búscalos con find_exercise y usa el ` +
            "nombre del catálogo, o añádelos con add_exercise si son nuevos.",
          unknown: counted.unknown,
        },
        "unknown_exercises",
      );
    }
    if (availableEquipment !== undefined) {
      const without = [...new Set(plan.days.flatMap((day) => day.exercises.map((e) => e.exercise)))].flatMap((name) => {
        const missing = missingMaterial(catalog(name)!, availableEquipment);
        return missing.length === 0 ? [] : [`${name} (${missing.map((m) => MATERIAL_LABELS[m]).join(", ")})`];
      });
      if (without.length > 0) {
        return log(
          {
            ok: false,
            error: `El usuario no tiene el material de: ${without.join("; ")}. Cámbialos por otros de list_exercises con su material y vuelve a guardar.`,
          },
          "material",
        );
      }
    }
    // The unit, the kind and the kilos come from the code, never from the model.
    const noMaximum = new Set<string>();
    for (const entry of plan.days.flatMap((day) => day.exercises)) {
      delete entry.unit;
      delete entry.kind;
      delete entry.loadKg;
      const exercise = deps.exercises.byKey(entry.exercise);
      if (exercise?.kind !== undefined) entry.kind = exercise.kind;
      if (exercise !== null && entry.loadPct !== undefined) {
        const maximum = entry.oneRepMaxKg ?? recentOneRepMax(deps, exercise);
        if (maximum === null) noMaximum.add(exercise.name);
        else entry.loadKg = loadForPct(maximum, entry.loadPct, loadStep(exercise, criteria));
      }
      if (catalog(entry.exercise)?.measure === "seconds") entry.unit = "seconds";
      else if (entry.repMax > MAX_REPS) {
        return log({ ok: false, error: `${entry.exercise}: ${entry.repMax} repeticiones son demasiadas (máximo ${MAX_REPS}).` }, "reps");
      }
    }
    const generic = !status.complete;
    const phase = phases?.phases[phases.activePhase];
    const phaseName = generic || phase === undefined ? "Genérica" : phase.name;
    const injuries = activeInjuries(deps);
    // The series: a small variation of the active routine continues it; anything else starts another.
    let series: { kind: "new" | "variation"; durationWeeks: number; startedOn: string | null } = {
      kind: "new",
      durationWeeks: requested,
      startedOn: null,
    };
    const active = deps.plans.getActive("training");
    const current = active === null ? null : (active.content as StoredRoutinePlan);
    const progress = active === null ? null : routineProgress(active, deps.timezone, deps.now(), deps.criteria);
    if (current !== null && progress !== null && !current.generic && current.phase === phaseName) {
      const issues = variationIssues(current.plan, plan, criteria.maxExerciseSwapsPerDay, catalog);
      if (issues.length === 0) {
        series = { kind: "variation", durationWeeks: progress.durationWeeks ?? requested, startedOn: progress.startedOn };
      } else if (progress.week < duration.min && routineConflicts(current.plan, catalog, injuries).length === 0) {
        const swaps = plural(criteria.maxExerciseSwapsPerDay, "ejercicio", "ejercicios");
        return log(
          {
            ok: false,
            error:
              `La rutina activa va por la semana ${progress.week} y no se sustituye por otra antes de la semana ` +
              `${duration.min}: hasta entonces solo cabe una variación pequeña de la activa. Una variación pequeña ` +
              `mantiene los mismos días (nombre, orden y día de la semana), el tipo de cada día y su actividad, y las ` +
              `sesiones por semana, y cambia como mucho ${swaps} por día (cuenta lo mayor entre los que quita y los que ` +
              `añade); las series, las repeticiones, el RIR y las notas cambian libremente. Lo que no cumple: ` +
              `${issues.join(" ")} Haz una variación pequeña o responde que la rutina sigue hasta la semana ${duration.min}.`,
          },
          "duration",
        );
      }
    }
    if (plan.deloadWeek !== undefined && plan.deloadWeek > series.durationWeeks) {
      return log({ ok: false, error: `La semana de descarga (${plan.deloadWeek}) cae fuera de la rutina, que dura ${series.durationWeeks} semanas.` }, "deload");
    }
    const conflicts = routineConflicts(plan, catalog, injuries);
    if (conflicts.length > 0) {
      hooks.onInjuryRelated?.();
      return log(
        {
          ok: false,
          error:
            "La rutina incumple las restricciones de lesiones activas (se aplican aunque el usuario aún no las haya " +
            "confirmado). Cambia esos ejercicios, o esa actividad, por otros que no las incumplan y vuelve a guardar.",
          conflicts,
        },
        "injuries",
      );
    }
    const range = criteria.weeklySetsPerMuscleGroup;
    const volume = checkVolume(counted.sets, range);
    if (volume.tooHigh.length > 0) {
      return log(
        {
          ok: false,
          error:
            `Volumen semanal por encima del máximo: ` +
            `${volume.tooHigh.map((g) => `${MUSCLE_GROUP_LABELS[g.group]}: ${g.sets} series`).join("; ")} ` +
            `(máximo saludable: ${range.max} series por grupo muscular). Quita series de esos grupos y vuelve a guardar.`,
          tooHigh: volume.tooHigh.map(groupView),
        },
        "volume",
      );
    }
    const { experience, trainingDays } = deps.profiles.get() ?? {};
    const minutes = plan.days.filter((day) => day.exercises.length > 0).map((day) => ({ day: day.name, minutes: sessionMinutes(day.exercises) }));
    const long = minutes.filter((day) => maxSessionMinutes !== undefined && day.minutes > maxSessionMinutes);
    const warnings = [
      ...long.map(({ day, minutes: m }) => `${day} dura unos ${m} minutos y el usuario tiene ${maxSessionMinutes}: quita ejercicios o series, o usa superseries.`),
      ...routineWarnings(plan, catalog, { goal, experience, trainingDays, defaultSets: range.default }),
      ...(noMaximum.size === 0 ? [] : [`No hay registros recientes para calcular los kilos de ${[...noMaximum].join(", ")}: di que empiece con una carga cómoda.`]),
    ];
    const content: StoredRoutinePlan = {
      plan,
      phase: phaseName,
      generic,
      weeklySets: counted.sets,
      lowVolume: volume.low,
      durationWeeks: series.durationWeeks,
      startedOn: series.startedOn,
      ...(goal === undefined ? {} : { goal }),
      ...(availableEquipment === undefined ? {} : { availableEquipment }),
      warnings,
    };
    const { id, version } = deps.plans.saveDraft("training", content, reason, deps.now());
    hooks.onDraftSaved?.(id);
    return log({
      ok: true,
      planId: id,
      version,
      generic,
      weeklySets: MUSCLE_GROUPS.filter((g) => (counted.sets[g] ?? 0) > 0).map((group) => groupView({ group, sets: counted.sets[group] ?? 0 })),
      lowVolume: volume.low.map((g) => ({ ...groupView(g), min: range.min })),
      volumeRange: { min: range.min, max: range.max },
      ...series,
      sessionMinutes: minutes,
      warnings,
    });
  } catch (error) {
    return failed(deps, "save_plan", error, "No se pudo guardar la rutina.");
  }
}

const listed = <T extends string>(values: readonly T[], labels: Record<T, string>) =>
  values.map((value) => `${value} (${labels[value]})`).join(", ");

/** The trainer's tools. The hooks let the agent report, from code, the draft it created and whether it touched an injury. */
export function createTrainerTools(deps: TrainerToolDeps, hooks: TrainerToolHooks) {
  const muscleGroup = z.enum(MUSCLE_GROUPS);
  const pattern = z.enum(MOVEMENT_PATTERNS);
  const intensity = z.enum(INTENSITIES).describe(`Intensidad: ${listed(INTENSITIES, INTENSITY_LABELS)}`);
  const date = z.string().optional().describe("Fecha AAAA-MM-DD; sin ella, hoy. Nunca una fecha futura");
  const patterns = z
    .array(pattern)
    .optional()
    .describe(`Patrones de movimiento que implica, para respetar las lesiones: ${listed(MOVEMENT_PATTERNS, MOVEMENT_PATTERN_LABELS)}`);
  const availableEquipment = z
    .array(z.enum(MATERIALS))
    .describe(
      `Todo el material con el que cuenta el usuario: ${listed(MATERIALS, MATERIAL_LABELS)}. «gym» lo incluye todo; la ` +
        "lista vacía es solo el peso corporal. Sale de la petición o, si no lo dice, del perfil: no añadas lo que no tiene",
    );
  const workoutFields = {
    date,
    routineDay: z
      .string()
      .optional()
      .describe("Día de la rutina al que corresponde, con su nombre en la rutina, siempre que se sepa; sin él, lo deduce el código"),
    notes: z.string().optional(),
    perceivedEffort: z.number().optional().describe("Esfuerzo percibido de la sesión, de 1 a 10"),
    durationMin: z.number().optional().describe("Minutos que duró la sesión, solo si lo dice el usuario"),
  };
  const entries = z.array(
    z.object({
      exercise: z.string().describe("Nombre del ejercicio en el catálogo"),
      sets: z.number().optional().describe("Número de series iguales; 1 si no lo dice"),
      reps: z.number().describe("Repeticiones por serie; segundos, si el ejercicio se mide en segundos"),
      loadKg: z.number().optional().describe("Carga en kg; vacío si es peso corporal"),
      rir: z.number().optional().describe("Repeticiones en reserva, si las dice"),
    }),
  );
  return {
    list_exercises: tool({
      description:
        "Todos los ejercicios del catálogo que se pueden hacer con un material, por grupo muscular, sin los que descarta " +
        "una lesión activa. Úsala para diseñar una rutina: una llamada con todo el material para la fuerza y otras para la movilidad y los estiramientos (`kind`), si los quieres.",
      inputSchema: z.object({
        availableEquipment,
        muscleGroup: muscleGroup.optional().describe("Solo este grupo principal"),
        explosive: z.boolean().optional().describe("true: solo los explosivos"),
        kind: z.enum(["strength", ...EXERCISE_KINDS]).optional().describe("strength (fuerza, por defecto), mobility (movilidad) o stretch (estiramientos)"),
      }),
      execute: async (input) => listExercises(deps, input),
    }),
    find_exercise: tool({
      description:
        "Busca un ejercicio en el catálogo por nombre o alias, sin distinguir tildes ni mayúsculas. Devuelve la " +
        "coincidencia exacta, si la hay, y candidatos parecidos, con su grupo muscular y sus patrones de movimiento.",
      inputSchema: z.object({ name: z.string().describe("Nombre como lo dice el usuario") }),
      execute: async (input) => findExercise(deps, input),
    }),
    add_exercise: tool({
      description:
        "Añade al catálogo un ejercicio que no está, solo si está claro cuál es. Rechaza un nombre o alias que ya " +
        "exista. Solo cuenta el grupo principal para el volumen semanal; los patrones permiten respetar las lesiones.",
      inputSchema: z.object({
        name: z.string().describe("Nombre habitual en español"),
        aliases: z.array(z.string()).optional().describe("Otras formas de llamarlo"),
        muscleGroup: muscleGroup.describe(`Grupo muscular principal: ${listed(MUSCLE_GROUPS, MUSCLE_GROUP_LABELS)}`),
        secondaryGroups: z.array(muscleGroup).optional().describe("Grupos secundarios, de la misma lista"),
        patterns: z
          .array(pattern)
          .describe(`Todos los patrones de movimiento que implica (vacío si ninguno): ${listed(MOVEMENT_PATTERNS, MOVEMENT_PATTERN_LABELS)}`),
        equipment: z.enum(EQUIPMENT).describe(`Con qué se hace: ${listed(EQUIPMENT, EQUIPMENT_LABELS)}. Decide el salto de carga`),
        needs: z.array(z.enum(FIXTURES)).optional().describe(`Qué más hace falta: ${listed(FIXTURES, FIXTURE_LABELS)}`),
        measure: z.enum(["reps", "seconds"]).optional().describe("seconds si se mide en segundos, como una plancha"),
        explosive: z.boolean().optional().describe("true si se hace a la máxima velocidad, como un salto"),
        kind: z.enum(EXERCISE_KINDS).optional().describe("mobility (movilidad) o stretch (estiramiento mantenido, en segundos); vacío si es de fuerza"),
      }),
      execute: async (input) => addExercise(deps, input),
    }),
    log_workout: tool({
      description:
        "Guarda una sesión de fuerza con sus series. «press banca 4x8 con 80» es una entrada con sets 4, reps 8 y " +
        "loadKg 80. Sin carga, peso corporal. Si un ejercicio no está en el catálogo no guarda nada y devuelve " +
        "candidatos. Devuelve, calculadas por código, la comparación con la sesión anterior de cada ejercicio y la " +
        "carga y repeticiones sugeridas para la siguiente, y avisos si alguno choca con una lesión activa.",
      inputSchema: z.object({ ...workoutFields, entries }),
      execute: async (input) => logWorkout(deps, input, hooks),
    }),
    correct_workout: tool({
      description:
        "Corrige una sesión de fuerza ya registrada, sin duplicarla. Envía su id (de get_workout_history) y solo lo que " +
        "cambia; si cambia alguna serie, `entries` es la lista completa ya corregida de toda la sesión, también con lo que " +
        "no cambia. Devuelve lo mismo que log_workout.",
      inputSchema: z.object({ sessionId: z.number(), ...workoutFields, entries: entries.optional() }),
      execute: async (input) => correctWorkout(deps, input, hooks),
    }),
    correct_activity: tool({
      description: "Corrige una actividad ya registrada: su id (de get_workout_history) y solo lo que cambia.",
      inputSchema: z.object({
        activityId: z.number(),
        date,
        type: z.string().optional(),
        durationMin: z.number().optional(),
        intensity: intensity.optional(),
        routineDay: z.string().optional(),
        patterns,
        notes: z.string().optional(),
      }),
      execute: async (input) => correctActivity(deps, input, hooks),
    }),
    delete_log: tool({
      description:
        "Borra para siempre un entreno o una actividad registrados. Solo si la petición dice que el usuario quiere borrar " +
        "ese registro; para cambiar un dato, correct_workout o correct_activity.",
      inputSchema: z.object({ kind: z.enum(["workout", "activity"]), id: z.number().describe("Id de get_workout_history") }),
      execute: async (input) => deleteLog(deps, input),
    }),
    log_activity: tool({
      description:
        "Guarda una sesión que no es de series y repeticiones: artes marciales, cardio, un partido… Devuelve avisos si " +
        "sus patrones de movimiento chocan con una lesión activa.",
      inputSchema: z.object({
        date,
        type: z.string().describe("Qué hizo, p. ej. «Judo» o «Carrera»"),
        durationMin: z.number().describe("Duración en minutos"),
        intensity,
        routineDay: z
          .string()
          .optional()
          .describe("Día de la rutina al que corresponde, con su nombre en la rutina, siempre que se sepa; sin él, lo deduce el código"),
        patterns,
        notes: z.string().optional(),
      }),
      execute: async (input) => logActivity(deps, input, hooks),
    }),
    get_workout_history: tool({
      description:
        "Sesiones de fuerza (con sus series) y actividades de los últimos días, con los totales calculados por código: " +
        "series y volumen en kg de cada sesión, y series por grupo muscular y número de sesiones y de actividades del periodo.",
      inputSchema: z.object({ days: z.number().optional().describe("Días hacia atrás, de 1 a 90; 14 por defecto") }),
      execute: async (input) => getWorkoutHistory(deps, input),
    }),
    get_exercise_progress: tool({
      description: "Evolución de un ejercicio por sesión, de la más reciente a la más antigua: series, serie más pesada y volumen en kg.",
      inputSchema: z.object({ exercise: z.string(), limit: z.number().optional().describe("Sesiones, de 1 a 20; 8 por defecto") }),
      execute: async (input) => getExerciseProgress(deps, input),
    }),
    estimate_loads: tool({
      description:
        "Estima por código el máximo a una repetición de un ejercicio con sus series de las últimas ocho semanas, y la carga " +
        "para un porcentaje o para unas repeticiones con unas en reserva. Úsala siempre que haya que decir kilos o porcentajes.",
      inputSchema: z.object({
        exercise: z.string().describe("Nombre del catálogo"),
        oneRepMaxKg: z.number().optional().describe("Su máximo, solo si lo dice el usuario"),
        pct: z.number().optional().describe("Porcentaje del máximo, de 30 a 100"),
        reps: z.number().optional().describe("Repeticiones por serie, si no hay porcentaje"),
        rir: z.number().optional().describe("Repeticiones en reserva, de 0 a 5"),
      }),
      execute: async (input) => estimateLoads(deps, input),
    }),
    get_active_plan: tool({
      description: "Devuelve la rutina activa y el borrador pendiente de confirmar, si lo hay.",
      inputSchema: z.object({}),
      execute: async () => getActiveRoutine(deps),
    }),
    save_plan: tool({
      description:
        "Valida y guarda la rutina como borrador: días (con nombre único y, si toca, día de la semana), ejercicios del " +
        "catálogo con series y rango de repeticiones, o una actividad como artes marciales, y el criterio de progresión. " +
        "El código rechaza ejercicios desconocidos, los que incumplen una lesión activa, el volumen semanal por encima " +
        "del máximo saludable y, antes de la duración mínima de la rutina activa, una rutina que no sea una variación " +
        "pequeña de ella; devuelve el detalle para que corrijas y vuelvas a guardar. Devuelve si es una rutina nueva " +
        "(kind: new) o una variación de la activa (kind: variation), su duración en semanas y `warnings`: lo que le falta o le " +
        "sobra según la revisión del código, para que lo corrijas o lo expliques.",
      inputSchema: z.object({
        plan: z.object({
          days: z.array(
            z.object({
              name: z.string().describe("Nombre del día, p. ej. «Torso» o «Pierna»"),
              weekday: z.string().optional().describe("mon, tue, wed, thu, fri, sat o sun"),
              exercises: z
                .array(
                  z.object({
                    exercise: z.string().describe("Nombre del catálogo"),
                    sets: z.number(),
                    repMin: z.number().describe("Repeticiones; segundos, si el ejercicio se mide en segundos"),
                    repMax: z.number(),
                    rir: z.number().optional().describe("Repeticiones en reserva objetivo"),
                    notes: z.string().optional(),
                    method: z.enum(METHODS).optional().describe(`Solo si no son series normales: ${listed(METHODS, METHOD_HOW)}`),
                    superset: z.string().optional().describe("Letra (A-F) común a los ejercicios seguidos que se hacen en superserie (2) o circuito (3 o más), con las mismas series"),
                    restSec: z.number().optional().describe("Descanso entre series, en segundos"),
                    tempo: z.string().optional().describe("Segundos de bajada, pausa y subida, como 3-1-1 o 3-1-X"),
                    loadPct: z.number().optional().describe("Carga de partida en % del máximo, de 30 a 100; los kilos los calcula el código"),
                    oneRepMaxKg: z.number().optional().describe("Máximo del ejercicio, solo si lo dice el usuario"),
                  }),
                )
                .optional(),
              activity: z.object({ type: z.string(), durationMin: z.number(), intensity, patterns, details: z.string().optional().describe("En qué consiste: ritmos, intervalos o asaltos, hasta 300 caracteres") }).optional(),
            }),
          ),
          progression: z.string().describe("Criterio de progresión, en palabras"),
          sessionsPerWeek: z
            .number()
            .optional()
            .describe("Sesiones por semana, de 1 a 14; obligatorio si algún día no tiene día de la semana (rotación)"),
          deloadWeek: z.number().optional().describe("Semana de descarga, dentro de la duración: el código deja la mitad de las series"),
          notes: z.string().optional(),
        }),
        goal: z.enum(TRAINING_GOALS).describe(`Para qué es la rutina: ${listed(TRAINING_GOALS, TRAINING_GOAL_LABELS)}`),
        availableEquipment,
        maxSessionMinutes: z.number().optional().describe("Minutos que tiene el usuario por sesión, solo si lo dice"),
        reason: z.string().describe("Motivo de la rutina o del cambio, en una frase"),
        durationWeeks: z
          .number()
          .optional()
          .describe(
            "Semanas que dura la rutina: un entero dentro del rango de duración de tu contexto; sin él, el valor por " +
              "defecto. Una variación pequeña conserva la de la rutina activa",
          ),
      }),
      execute: async (input) => saveRoutine(deps, input, hooks),
    }),
  };
}

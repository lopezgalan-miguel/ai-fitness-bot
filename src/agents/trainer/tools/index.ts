import { tool } from "ai";
import { z } from "zod";
import type { Criteria } from "../../../domain/criteria.ts";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import {
  activityConflicts,
  checkVolume,
  compareWithPrevious,
  exerciseConflicts,
  exerciseKey,
  exerciseSchema,
  hasCautions,
  inferActivityDay,
  inferWorkoutDay,
  INTENSITIES,
  INTENSITY_LABELS,
  isLowerBody,
  MOVEMENT_PATTERN_LABELS,
  MOVEMENT_PATTERNS,
  EQUIPMENT_LABELS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  routineConflicts,
  routinePlanSchema,
  routineWeek,
  suggestNext,
  topSet,
  variationIssues,
  volumeLoadKg,
  weeklySets,
  type Comparison,
  type Exercise,
  type ExerciseConflict,
  type GroupSets,
  type InjuryRestrictions,
  type MuscleGroup,
  type MuscleGroupSets,
  type RoutineConflict,
  type RoutinePlan,
  type SetEntry,
  type Suggestion,
} from "../../../domain/training.ts";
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
  "Faltan los criterios del autor (config/criteria.json): no puedo validar el volumen de la rutina. Díselo al manager.";

const MISSING_TRAINING_CRITERIA =
  "Faltan los criterios de entrenamiento del autor (sección training de config/criteria.json): no puedo validar el " +
  "volumen de la rutina. Díselo al manager.";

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
});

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

const logWorkoutSchema = z
  .object({
    date: existingIsoDate.optional(),
    routineDay: z.string().trim().min(1).max(60).optional(),
    notes: z.string().trim().max(500).optional(),
    perceivedEffort: z.number().int().min(1).max(10).optional(),
    entries: z
      .array(
        z
          .object({
            exercise: z.string().trim().min(1).max(80),
            sets: z.number().int().min(1).max(10).default(1),
            reps: z.number().int().min(1).max(100),
            loadKg: z.number().min(0).max(500).optional(),
            rir: z.number().min(0).max(10).optional(),
          })
          .strict(),
      )
      .min(1)
      .max(40),
  })
  .strict();

type RepRange = { min: number; max: number; from: "routine" | "default" };

/** The rep range of the exercise in the active routine (the first time it appears), or the author's default. */
function repRangeFor(deps: TrainerToolDeps, exercise: StoredExercise, criteria: TrainingCriteria): RepRange {
  const active = deps.plans.getActive("training");
  if (active !== null) {
    const { plan } = active.content as StoredRoutinePlan;
    for (const entry of plan.days.flatMap((day) => day.exercises)) {
      if (deps.exercises.byKey(entry.exercise)?.id === exercise.id) return { min: entry.repMin, max: entry.repMax, from: "routine" };
    }
  }
  const { min, max } = criteria.progression.defaultRepRange;
  return { min, max, from: "default" };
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
  previousDate: string | null;
  comparison: Comparison;
  repRange: RepRange | null;
  suggestion: Suggestion | null;
};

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
    const resolved = parsed.data.entries.map((entry) => ({ entry, exercise: deps.exercises.byKey(entry.exercise) }));
    const unknown = resolved.filter((r) => r.exercise === null).map((r) => unknownOf(deps, r.entry.exercise));
    if (unknown.length > 0) {
      return logged(deps, "log_workout", { ok: false, error: unknownError(unknown), unknown }, { reason: "unknown_exercise" });
    }
    // Entries of the same exercise go together, in the order the user first named it.
    const byExercise = new Map<number, { exercise: StoredExercise; sets: SetEntry[] }>();
    for (const { entry, exercise } of resolved as { entry: (typeof resolved)[number]["entry"]; exercise: StoredExercise }[]) {
      const block = byExercise.get(exercise.id) ?? { exercise, sets: [] };
      // A load of 0 kg is bodyweight.
      const loadKg = entry.loadKg === undefined || entry.loadKg === 0 ? null : entry.loadKg;
      for (let i = 0; i < entry.sets; i += 1) block.sets.push({ reps: entry.reps, loadKg, rir: entry.rir ?? null });
      byExercise.set(exercise.id, block);
    }
    const sets: SetInput[] = [...byExercise.values()].flatMap(({ exercise, sets: entries }) =>
      entries.map((set, i) => ({ exerciseId: exercise.id, setNumber: i + 1, reps: set.reps, loadKg: set.loadKg, rir: set.rir ?? null })),
    );
    const catalog = catalogOf(deps);
    const routineDay = routineDayName(deps, parsed.data.routineDay, (plan) =>
      inferWorkoutDay(plan, [...byExercise.values()].map(({ exercise }) => exercise.name), catalog),
    );
    const sessionId = deps.workouts.logSession(
      {
        date: date.date,
        routineDay,
        notes: parsed.data.notes ?? null,
        perceivedEffort: parsed.data.perceivedEffort ?? null,
        sets,
      },
      deps.now(),
    );
    const injuries = activeInjuries(deps);
    const criteria = trainingCriteria(deps);
    const warnings: string[] = [];
    const exercises: LoggedExercise[] = [...byExercise.values()].map(({ exercise, sets: current }) => {
      const previous = deps.workouts.previousSetsFor(exercise.id, sessionId);
      const repRange = criteria === null ? null : repRangeFor(deps, exercise, criteria);
      const suggestion =
        criteria === null || repRange === null
          ? null
          : suggestNext({
              sets: current,
              repRange,
              lowerBody: isLowerBody(exercise.muscleGroup),
              dumbbell: exercise.equipment === "dumbbell",
              increments: criteria.progression,
            });
      for (const conflict of exerciseConflicts(exercise, injuries)) warnings.push(injuryWarning(exercise.name, conflict));
      return {
        exercise: exercise.name,
        sets: current.length,
        previousDate: previous?.date ?? null,
        comparison: compareWithPrevious(current, previous?.sets ?? null),
        repRange,
        suggestion,
      };
    });
    if (warnings.length > 0) hooks.onInjuryRelated?.();
    return logged(deps, "log_workout", { ok: true as const, sessionId, date: date.date, routineDay, exercises, warnings });
  } catch (error) {
    return failed(deps, "log_workout", error, "No se pudo guardar el entreno.");
  }
}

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
      const group: MuscleGroup | undefined = deps.exercises.byKey(set.exercise)?.muscleGroup;
      if (group !== undefined) byGroup[group] = (byGroup[group] ?? 0) + 1;
    }
    return logged(deps, "get_workout_history", {
      ok: true as const,
      fromDate,
      sessions: sessions.map((session) => ({ ...session, totalSets: session.sets.length, volumeKg: volumeLoadKg(session.sets) })),
      activities: activities.map((a) => ({ ...a, intensityLabel: INTENSITY_LABELS[a.intensity] })),
      totals: {
        sessions: sessions.length,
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
 */
export function saveRoutine(
  deps: TrainerToolDeps,
  input: { plan: unknown; reason: unknown; durationWeeks?: unknown },
  hooks: TrainerToolHooks = {},
): SaveRoutineResult {
  const log = (result: SaveRoutineResult, reason?: string) => {
    deps.logger.info("tool_called", { tool: "save_plan", ok: result.ok, ...(reason ? { reason } : {}) });
    return result;
  };
  const parsed = routinePlanSchema.safeParse(input.plan);
  if (!parsed.success) return log({ ok: false, error: `Rutina no válida. ${issuesOf(parsed.error)}` }, "invalid_input");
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
            "responde que el manager debe preguntar al usuario si quiere una rutina genérica mientras tanto.",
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
            `(máximo del autor: ${range.max} series por grupo muscular). Quita series de esos grupos y vuelve a guardar.`,
          tooHigh: volume.tooHigh.map(groupView),
        },
        "volume",
      );
    }
    const content: StoredRoutinePlan = {
      plan,
      phase: phaseName,
      generic,
      weeklySets: counted.sets,
      lowVolume: volume.low,
      durationWeeks: series.durationWeeks,
      startedOn: series.startedOn,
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
  return {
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
          .optional()
          .describe(`Patrones de movimiento que implica: ${listed(MOVEMENT_PATTERNS, MOVEMENT_PATTERN_LABELS)}`),
      }),
      execute: async (input) => addExercise(deps, input),
    }),
    log_workout: tool({
      description:
        "Guarda una sesión de fuerza con sus series. «press banca 4x8 con 80» es una entrada con sets 4, reps 8 y " +
        "loadKg 80. Sin carga, peso corporal. Si un ejercicio no está en el catálogo no guarda nada y devuelve " +
        "candidatos. Devuelve, calculadas por código, la comparación con la sesión anterior de cada ejercicio y la " +
        "carga y repeticiones sugeridas para la siguiente, y avisos si alguno choca con una lesión activa.",
      inputSchema: z.object({
        date,
        routineDay: z
          .string()
          .optional()
          .describe("Día de la rutina al que corresponde, con su nombre en la rutina, siempre que se sepa; sin él, lo deduce el código"),
        notes: z.string().optional(),
        perceivedEffort: z.number().optional().describe("Esfuerzo percibido de la sesión, de 1 a 10"),
        entries: z.array(
          z.object({
            exercise: z.string().describe("Nombre del ejercicio en el catálogo"),
            sets: z.number().optional().describe("Número de series iguales; 1 si no lo dice"),
            reps: z.number().describe("Repeticiones por serie"),
            loadKg: z.number().optional().describe("Carga en kg; vacío si es peso corporal"),
            rir: z.number().optional().describe("Repeticiones en reserva, si las dice"),
          }),
        ),
      }),
      execute: async (input) => logWorkout(deps, input, hooks),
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
        "del máximo del autor y, antes de la duración mínima de la rutina activa, una rutina que no sea una variación " +
        "pequeña de ella; devuelve el detalle para que corrijas y vuelvas a guardar. Devuelve si es una rutina nueva " +
        "(kind: new) o una variación de la activa (kind: variation), y su duración en semanas.",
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
                    repMin: z.number(),
                    repMax: z.number(),
                    rir: z.number().optional().describe("Repeticiones en reserva objetivo"),
                    notes: z.string().optional(),
                  }),
                )
                .optional(),
              activity: z.object({ type: z.string(), durationMin: z.number(), intensity, patterns }).optional(),
            }),
          ),
          progression: z.string().describe("Criterio de progresión, en palabras"),
          sessionsPerWeek: z
            .number()
            .optional()
            .describe("Sesiones por semana, de 1 a 14; obligatorio si algún día no tiene día de la semana (rotación)"),
          notes: z.string().optional(),
        }),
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

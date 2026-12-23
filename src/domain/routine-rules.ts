import { maxRepsAt } from "./loads.ts";
import type { ExperienceLevel, Weekday } from "./profile.ts";
import { WEEKDAYS } from "./profile.ts";
import { FATIGUE_METHODS, HARD_METHODS } from "./training-methods.ts";
import { exerciseKey, MUSCLE_GROUP_LABELS, weeklyFactor, weeklySets, type Exercise, type MuscleGroup, type RoutineDay, type RoutinePlan, type TrainingGoal } from "./training.ts";

/**
 * What a routine is reviewed against. Sources and reasons are in knowledge/criterios-entrenamiento.md:
 * change both together. They warn and never reject: a phase, a sport or an injury may justify the
 * exception, and then the trainer explains it.
 */
export const ROUTINE_RULES = {
  /** Days a week each large group is trained (ACSM). */
  minDaysPerGroup: 2,
  /** Sets from which a group counts as worked hard on a day: two such days do not go together. */
  hardSets: 3,
  hardLegSets: 6,
  /** Moderate minutes a week; a vigorous one counts twice (WHO). */
  aerobicMinutes: 150,
  /** A moderate activity up to this long, without impact or striking (a walk), leaves the day free. */
  easyMinutes: 60,
  maxSetsPerDay: 25,
  maxHardActivities: 3,
  minStrengthDaysInDeficit: 2,
  /** Weekly sets per group to gain muscle (ACSM), and to keep it in a deficit. */
  muscleSets: 10,
  strengthReps: 6,
  minEnduranceSessions: 2,
  /** Seconds of static stretching of one muscle that take strength away right after (Kay 2012, Behm 2016). */
  longStretchSec: 60,
  minFlexibilityDays: 3,
  /** From this percentage of the maximum, not for a beginner. */
  heavyPct: 85,
  /** Reps above the formula that some people still get at a percentage. */
  repsMargin: 2,
} as const;

export type RoutineContext = {
  goal?: TrainingGoal | undefined;
  experience?: ExperienceLevel | undefined;
  trainingDays?: readonly Weekday[] | undefined;
  /** The default weekly sets per group: a beginner stays at or under it. */
  defaultSets?: number | undefined;
};

/** The large areas a balanced week covers. Glutes and hamstrings work together at the hip. */
const AREAS: readonly { label: string; groups: readonly MuscleGroup[] }[] = [
  { label: "pecho", groups: ["chest"] },
  { label: "espalda", groups: ["back"] },
  { label: "hombros", groups: ["shoulders"] },
  { label: "cuádriceps", groups: ["quads"] },
  { label: "isquiotibiales y glúteos", groups: ["hamstrings", "glutes"] },
  { label: "abdomen", groups: ["abs"] },
];
const LARGE: readonly MuscleGroup[] = ["chest", "back", "shoulders", "quads", "hamstrings", "glutes"];
const LEGS: readonly MuscleGroup[] = ["quads", "hamstrings", "glutes"];

/** `exercises` are those of strength; `flexible`, how many of mobility or stretching. */
type Reviewed = { day: RoutineDay; exercises: { exercise: Exercise; sets: number; repMin: number }[]; flexible: number };

const setsOf = ({ exercises }: Reviewed, groups: readonly MuscleGroup[]) =>
  exercises.filter(({ exercise }) => groups.includes(exercise.muscleGroup)).reduce((sum, { sets }) => sum + sets, 0);

/** Whether a day asks for recovery: strength, or an activity harder than a walk. */
function isDemanding({ day: { activity }, exercises }: Reviewed): boolean {
  if (exercises.length > 0) return true;
  if (activity === undefined || activity.intensity === "low") return false;
  const hits = activity.patterns?.some((pattern) => pattern === "impact" || pattern === "striking") ?? false;
  return activity.intensity === "high" || hits || activity.durationMin > ROUTINE_RULES.easyMinutes;
}

/** Each day with the one after it in the calendar, Sunday with Monday. Only days with a weekday. */
function consecutive(days: Reviewed[]): [Reviewed, Reviewed][] {
  return days.flatMap((today): [Reviewed, Reviewed][] => {
    if (today.day.weekday === undefined) return [];
    const next = WEEKDAYS[(WEEKDAYS.indexOf(today.day.weekday) + 1) % 7];
    const after = days.find(({ day }) => day.weekday === next);
    return after === undefined ? [] : [[today, after]];
  });
}

/** What a routine lacks or overdoes, in Spanish, for the trainer to fix or explain. Empty when it is sound. */
export function routineWarnings(plan: RoutinePlan, catalog: (name: string) => Exercise | null, context: RoutineContext = {}): string[] {
  const { goal, experience, trainingDays, defaultSets } = context;
  const rules = ROUTINE_RULES;
  const factor = weeklyFactor(plan);
  const days = plan.days.map((day): Reviewed => {
    const known = day.exercises.flatMap(({ exercise: name, sets, repMin }) => {
      const exercise = catalog(name);
      return exercise === null ? [] : [{ exercise, sets, repMin }];
    });
    const exercises = known.filter(({ exercise }) => exercise.kind === undefined);
    return { day, exercises, flexible: known.length - exercises.length };
  });
  const strength = days.filter(({ exercises }) => exercises.length > 0);
  const activities = days.flatMap(({ day }) => (day.activity === undefined ? [] : [day.activity]));
  const perWeek = (count: number) => Math.round(count * factor * 10) / 10;
  const warnings: string[] = [];

  if (strength.length > 0) {
    const daysOf = (groups: readonly MuscleGroup[]) =>
      strength.filter(({ exercises }) => exercises.some(({ exercise: e }) => [e.muscleGroup, ...e.secondaryGroups].some((g) => groups.includes(g)))).length;
    const names = (areas: typeof AREAS) => areas.map(({ label }) => label).join(", ");
    const missing = AREAS.filter(({ groups }) => daysOf(groups) === 0);
    if (missing.length > 0) warnings.push(`Sin trabajo de: ${names(missing)}.`);
    const rare = AREAS.filter(({ groups }) => daysOf(groups) > 0 && perWeek(daysOf(groups)) < rules.minDaysPerGroup);
    if (rare.length > 0) warnings.push(`Solo una vez por semana: ${names(rare)}. Lo recomendable son ${rules.minDaysPerGroup} días.`);
    const push = days.reduce((sum, day) => sum + setsOf(day, ["chest"]), 0);
    const pull = days.reduce((sum, day) => sum + setsOf(day, ["back"]), 0);
    if (pull > 0 && pull < push) warnings.push(`Hay menos series de espalda (${perWeek(pull)}) que de pecho (${perWeek(push)}).`);
  }

  for (const [today, next] of consecutive(days)) {
    const both = LARGE.filter((group) => setsOf(today, [group]) >= rules.hardSets && setsOf(next, [group]) >= rules.hardSets);
    if (both.length > 0) {
      warnings.push(`${today.day.name} y ${next.day.name} van seguidos y cargan lo mismo sin 48 horas: ${both.map((g) => MUSCLE_GROUP_LABELS[g]).join(", ")}.`);
    }
    if (setsOf(today, LEGS) >= rules.hardLegSets && next.day.activity?.intensity === "high") {
      warnings.push(`Pierna exigente en ${today.day.name}, justo antes de ${next.day.activity.type} a intensidad alta.`);
    }
  }

  const demanding = days.filter(isDemanding);
  if (perWeek(demanding.length) >= 7) warnings.push("No queda ningún día sin entreno exigente en la semana.");
  const hard = activities.filter(({ intensity }) => intensity === "high").length;
  if (perWeek(hard) > rules.maxHardActivities) warnings.push(`${perWeek(hard)} sesiones de intensidad alta a la semana: como mucho ${rules.maxHardActivities}.`);

  const weight = { low: 0, moderate: 1, high: 2 } as const;
  const minutes = perWeek(activities.reduce((sum, a) => sum + a.durationMin * weight[a.intensity], 0));
  if (minutes < rules.aerobicMinutes) {
    warnings.push(
      `La rutina suma ${minutes} minutos semanales de actividad aeróbica (la vigorosa cuenta doble) y lo recomendable son ` +
        `${rules.aerobicMinutes}: añádela o di cómo completarla, por ejemplo caminando a paso ligero.`,
    );
  }

  if (trainingDays !== undefined) {
    const outside = days.filter((d) => d.day.weekday !== undefined && !trainingDays.includes(d.day.weekday) && isDemanding(d));
    if (outside.length > 0) warnings.push(`No está entre los días disponibles del perfil: ${outside.map(({ day }) => day.name).join(", ")}.`);
  }
  for (const { day, exercises } of days) {
    const seen = new Set<string>();
    const repeated = exercises.filter(({ exercise }) => {
      const key = exerciseKey(exercise.name);
      return seen.has(key) || !seen.add(key);
    });
    if (repeated.length > 0) warnings.push(`${day.name} repite ${repeated.map(({ exercise }) => exercise.name).join(", ")}.`);
    const total = exercises.reduce((sum, { sets }) => sum + sets, 0);
    if (total > rules.maxSetsPerDay) warnings.push(`${day.name} tiene ${total} series: más de ${rules.maxSetsPerDay} hacen una sesión muy larga.`);
  }

  const { sets } = weeklySets(plan, catalog);
  const listed = (groups: readonly MuscleGroup[]) => groups.map((g) => `${MUSCLE_GROUP_LABELS[g]} (${sets[g] ?? 0})`).join(", ");
  if (experience === "beginner" && defaultSets !== undefined) {
    const much = LARGE.filter((g) => (sets[g] ?? 0) > defaultSets);
    if (much.length > 0) warnings.push(`Muchas series para un principiante, mejor hasta ${defaultSets}: ${listed(much)}.`);
  }

  // How the sets are done.
  const entries = plan.days.flatMap((day) => day.exercises.flatMap((entry) => {
    const exercise = catalog(entry.exercise);
    return exercise === null ? [] : [{ ...entry, exercise }];
  }));
  const quoted = (list: typeof entries) => [...new Set(list.map(({ exercise }) => exercise.name))].join(", ");
  const hardOnes = entries.filter(({ method, loadPct }) => (method !== undefined && HARD_METHODS.includes(method)) || (loadPct ?? 0) >= rules.heavyPct);
  if (experience === "beginner" && hardOnes.length > 0) {
    warnings.push(`Método o carga poco adecuados para un principiante, mejor series normales: ${quoted(hardOnes)}.`);
  }
  const risky = entries.filter(({ method, exercise }) => method !== undefined && FATIGUE_METHODS.includes(method) && (exercise.explosive === true || exercise.patterns.includes("axial_load")));
  if (risky.length > 0) warnings.push(`Con la fatiga de ese método se pierde la técnica en ${quoted(risky)}: úsalo en máquinas o aislados.`);
  for (const { exercise, repMax, loadPct } of entries) {
    if (loadPct !== undefined && exercise.explosive !== true && repMax > maxRepsAt(loadPct) + rules.repsMargin) {
      warnings.push(`Con el ${loadPct} % del máximo no suelen salir ${repMax} repeticiones de ${exercise.name}: baja las repeticiones o el porcentaje.`);
    }
  }
  const early = plan.days.filter((day) => {
    const lastStrength = day.exercises.findLastIndex((e) => catalog(e.exercise)?.kind === undefined);
    return day.exercises.some((e, i) => i < lastStrength && catalog(e.exercise)?.kind === "stretch" && e.sets * e.repMax >= rules.longStretchSec);
  });
  if (early.length > 0) warnings.push(`Estiramientos largos antes de la fuerza en ${early.map(({ name }) => name).join(", ")}: restan fuerza, ponlos al final.`);

  // What each goal needs besides.
  if (goal === "flexibility" && perWeek(days.filter(({ flexible }) => flexible > 0).length) < rules.minFlexibilityDays) {
    warnings.push(`Para ganar flexibilidad conviene trabajarla al menos ${rules.minFlexibilityDays} días a la semana.`);
  }
  if (goal === "martial_arts" && days.every(({ flexible }) => flexible === 0)) {
    warnings.push("Falta movilidad de cadera, columna y hombro para las patadas y los golpes.");
  }
  const all = days.flatMap(({ exercises }) => exercises);
  if (goal === "fat_loss" && perWeek(strength.length) < rules.minStrengthDaysInDeficit) {
    warnings.push("Para mantener el músculo al perder peso hacen falta al menos dos días de fuerza.");
  }
  if ((goal === "muscle" || goal === "fat_loss") && experience !== "beginner") {
    const short = (["chest", "back", "quads"] as const).filter((g) => (sets[g] ?? 0) < rules.muscleSets);
    if (short.length > 0) warnings.push(`Para ganar músculo, o no perderlo en déficit, conviene llegar a unas ${rules.muscleSets} series semanales: ${listed(short)}.`);
  }
  if (goal === "strength" && experience !== "beginner" && !all.some(({ repMin }) => repMin <= rules.strengthReps)) {
    warnings.push(`Para ganar fuerza falta trabajo pesado: algún básico a ${rules.strengthReps} repeticiones o menos.`);
  }
  if ((goal === "power" || goal === "martial_arts") && !all.some(({ exercise }) => exercise.explosive === true)) {
    warnings.push("Falta trabajo explosivo (saltos, lanzamientos o cargas ligeras a máxima velocidad).");
  }
  if (goal === "endurance" || goal === "running") {
    if (perWeek(activities.length) < rules.minEnduranceSessions) warnings.push("Para mejorar la resistencia hacen falta al menos dos sesiones aeróbicas a la semana.");
    else if (hard > activities.length / 2) warnings.push("Más de la mitad de las sesiones aeróbicas son de intensidad alta: la mayor parte tiene que ser suave.");
  }
  return warnings;
}

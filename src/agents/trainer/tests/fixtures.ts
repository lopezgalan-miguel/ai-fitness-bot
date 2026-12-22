import { exerciseSchema, type Exercise, type RoutinePlan } from "../../../domain/training.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { WorkoutsRepo } from "../../../storage/repos/workouts-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import type { TrainerToolDeps } from "../tools/index.ts";

export const USER_ID = 111111111;
export const TODAY = new Date("2026-01-15T10:00:00Z");

const ex = (value: Partial<Exercise> & { name: string; muscleGroup: Exercise["muscleGroup"] }): Exercise => exerciseSchema.parse(value);

/** Fictitious catalog: a few common exercises, enough to test names, aliases, groups and patterns. */
export const CATALOG: Exercise[] = [
  ex({ name: "Press banca", aliases: ["press de banca"], muscleGroup: "chest", secondaryGroups: ["triceps", "shoulders"], patterns: ["horizontal_push"] }),
  ex({ name: "Press militar", muscleGroup: "shoulders", secondaryGroups: ["triceps"], patterns: ["overhead", "axial_load"] }),
  ex({ name: "Press inclinado con mancuernas", aliases: ["press inclinado"], muscleGroup: "chest", patterns: ["horizontal_push"], equipment: "dumbbell" }),
  ex({ name: "Dominadas", aliases: ["dominada"], muscleGroup: "back", secondaryGroups: ["biceps"], patterns: ["vertical_pull", "grip"] }),
  ex({ name: "Sentadilla", muscleGroup: "quads", secondaryGroups: ["glutes"], patterns: ["squat", "axial_load"] }),
  ex({ name: "Peso muerto rumano", muscleGroup: "hamstrings", secondaryGroups: ["glutes"], patterns: ["hip_hinge", "grip"] }),
];

/**
 * Fictitious man, 61 kg, 168 cm, beginner, training on Monday, Thursday and Saturday. The interview is
 * complete unless the options say otherwise.
 */
export function trainerFixture(opts: { smartGoal?: boolean; phases?: boolean; now?: Date } = {}) {
  const db = openDatabase(":memory:");
  const lines: string[] = [];
  const now = opts.now ?? TODAY;
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save({
    goal: "Ganar fuerza",
    experience: "beginner",
    trainingDays: ["mon", "thu", "sat"],
    equipment: ["barra", "mancuernas"],
    foodPreferences: ["legumbres"],
    sex: "M",
    birthDate: "1992-04-10",
    heightCm: 168,
    weightKg: 61,
    activityLevel: "moderate",
    foodExclusions: [],
    weeklyFoodBudgetEur: 60,
    hasDietedBefore: false,
  });
  const goalPhases = new GoalPhasesRepo(db, USER_ID);
  if (opts.phases !== false) {
    goalPhases.save({ finalGoal: "Ganar fuerza", phases: [{ name: "Recomposición", focus: "Fuerza básica", energy: "maintenance" }] });
  }
  const goals = new GoalsRepo(db, USER_ID);
  if (opts.phases !== false && opts.smartGoal !== false) {
    const id = goals.propose(
      { agent: "manager", phaseIndex: 0, metric: "sentadilla", startValue: 60, targetValue: 80, unit: "kg", deadline: "2026-06-01" },
      now,
    );
    goals.activate(id, now);
  }
  const exercises = new ExercisesRepo(db, USER_ID);
  exercises.upsertSeed(CATALOG, now);
  const logger = createLogger("info", (line) => lines.push(line));
  const deps: TrainerToolDeps = {
    webSearch: null,
    profiles,
    goalPhases,
    goals,
    plans: new PlansRepo(db, USER_ID),
    exercises,
    workouts: new WorkoutsRepo(db, USER_ID),
    injuries: new InjuriesRepo(db, USER_ID),
    criteria: TEST_CRITERIA,
    logger,
    timezone: "Europe/Madrid",
    now: () => now,
  };
  return { db, deps, lines };
}

/**
 * Weekly sets by main group: chest 6, back 6, quads 6 (all at the test minimum) and hamstrings 3
 * (below it), plus a martial arts day.
 */
export function routine(): RoutinePlan {
  return {
    days: [
      {
        name: "Torso",
        weekday: "mon",
        exercises: [
          { exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 },
          { exercise: "Dominadas", sets: 3, repMin: 6, repMax: 10 },
        ],
      },
      {
        name: "Pierna y torso",
        weekday: "thu",
        exercises: [
          { exercise: "Sentadilla", sets: 6, repMin: 3, repMax: 5 },
          { exercise: "Peso muerto rumano", sets: 3, repMin: 8, repMax: 10 },
          { exercise: "press inclinado", sets: 3, repMin: 8, repMax: 12 },
          { exercise: "Dominadas", sets: 3, repMin: 6, repMax: 10 },
        ],
      },
      { name: "Artes marciales", weekday: "sat", exercises: [], activity: { type: "Judo", durationMin: 90, intensity: "high" } },
    ],
    progression: "Doble progresión: al llegar al tope del rango en todas las series, sube la carga.",
  };
}

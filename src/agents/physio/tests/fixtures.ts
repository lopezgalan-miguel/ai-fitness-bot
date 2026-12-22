import { exerciseSchema, type Exercise, type RoutinePlan } from "../../../domain/training.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { StoredRoutinePlan } from "../../trainer/tools/index.ts";
import type { PhysioToolDeps } from "../tools/index.ts";

export const USER_ID = 111111111;
export const TODAY = new Date("2026-01-15T10:00:00Z");

const ex = (value: Partial<Exercise> & { name: string; muscleGroup: Exercise["muscleGroup"] }): Exercise => exerciseSchema.parse(value);

/** Fictitious catalog: enough exercises to clash, or not, with a shoulder or a knee. */
export const CATALOG: Exercise[] = [
  ex({ name: "Press banca", muscleGroup: "chest", secondaryGroups: ["triceps", "shoulders"], patterns: ["horizontal_push"] }),
  ex({ name: "Press militar", muscleGroup: "shoulders", secondaryGroups: ["triceps"], patterns: ["overhead", "axial_load"] }),
  ex({ name: "Remo con barra", muscleGroup: "back", secondaryGroups: ["biceps"], patterns: ["horizontal_pull", "hip_hinge"] }),
  ex({ name: "Sentadilla", muscleGroup: "quads", secondaryGroups: ["glutes"], patterns: ["squat", "axial_load"] }),
];

/** A fictitious routine: upper body on Monday, legs on Thursday. */
export function routine(): RoutinePlan {
  return {
    days: [
      {
        name: "Torso",
        weekday: "mon",
        exercises: [
          { exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 },
          { exercise: "Press militar", sets: 3, repMin: 8, repMax: 10 },
          { exercise: "Remo con barra", sets: 3, repMin: 8, repMax: 10 },
        ],
      },
      { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }] },
    ],
    progression: "Doble progresión.",
  };
}

/** Fictitious woman, 58 kg, 165 cm, intermediate. With `routine`, an active routine. */
export function physioFixture(opts: { routine?: boolean; now?: Date } = {}) {
  const db = openDatabase(":memory:");
  const lines: string[] = [];
  const now = opts.now ?? TODAY;
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save({
    goal: "Mantener la forma",
    experience: "intermediate",
    trainingDays: ["mon", "thu"],
    equipment: ["barra"],
    foodPreferences: [],
    sex: "F",
    birthDate: "1990-07-21",
    heightCm: 165,
    weightKg: 58,
    activityLevel: "moderate",
    foodExclusions: [],
    weeklyFoodBudgetEur: 50,
    hasDietedBefore: false,
  });
  const exercises = new ExercisesRepo(db, USER_ID);
  exercises.upsertSeed(CATALOG, now);
  const plans = new PlansRepo(db, USER_ID);
  if (opts.routine === true) {
    const content: StoredRoutinePlan = { plan: routine(), phase: "Mantenimiento", generic: false, weeklySets: {}, lowVolume: [] };
    const { id } = plans.saveDraft("training", content, "Rutina de prueba", now);
    plans.activate(id, now);
  }
  const deps: PhysioToolDeps = {
    webSearch: null,
    profiles,
    plans,
    exercises,
    injuries: new InjuriesRepo(db, USER_ID),
    logger: createLogger("info", (line) => lines.push(line)),
    timezone: "Europe/Madrid",
    now: () => now,
  };
  return { db, deps, lines };
}

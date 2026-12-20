import type { DatabaseSync } from "node:sqlite";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../src/storage/repos/injuries-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";

/** The manager's training and injury dependencies, for tests that never reach the trainer or the physio. */
export function idleTrainingTeam(db: DatabaseSync, userId: number) {
  return {
    injuries: new InjuriesRepo(db, userId),
    exercises: new ExercisesRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    trainer: { ask: async () => ({ reply: "", draftPlanId: null, injuryRelated: false }) },
    physio: {
      ask: async () => ({ reply: "", injuryIds: [] }),
      review: async () => ({ concerns: [], tokens: { input: 0, output: 0 } }),
    },
  };
}

/** What the channel handler needs for /entreno, for tests that never use it. */
export function idleTrainingChannel(db: DatabaseSync, userId: number) {
  return {
    messages: new MessageRepo(db, userId),
    plans: new PlansRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    timezone: "Europe/Madrid",
  };
}

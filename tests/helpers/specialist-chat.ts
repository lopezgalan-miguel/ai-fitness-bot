import type { DatabaseSync } from "node:sqlite";
import type { MockLanguageModelV4 } from "ai/test";
import { createProposalTracker } from "../../src/agents/shared/proposals.ts";
import type { Logger } from "../../src/logger.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../src/storage/repos/injuries-repo.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProposalsRepo } from "../../src/storage/repos/proposals-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";
import type { RoutineConcern } from "../../src/domain/training.ts";

/** What a specialist's chat needs over the fixture of its tools, with a physio that has no concerns. */
export function specialistChatDeps<C extends "trainer" | "dietitian">(chat: C, db: DatabaseSync, userId: number, opts: { model: MockLanguageModelV4; logger: Logger; now: () => Date }) {
  const settings = new SettingsRepo(db, userId);
  return {
    chat,
    model: opts.model,
    logger: opts.logger,
    now: opts.now,
    timezone: "Europe/Madrid",
    knowledge: { persona: "PERSONA", role: "ROL", prompt: "PROMPT", criteria: "CRITERIOS" },
    maxSteps: 10,
    historyMaxMessages: 30,
    messages: new MessageRepo(db, userId, chat),
    otherChats: [{ chat: "manager" as const, messages: new MessageRepo(db, userId) }],
    settings,
    marks: new DayMarksRepo(db, userId),
    measurements: new MeasurementsRepo(db, userId),
    injuries: new InjuriesRepo(db, userId),
    exercises: new ExercisesRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    meals: new MealsRepo(db, userId),
    proposals: createProposalTracker({ repo: new ProposalsRepo(db, userId), now: opts.now }),
    // Whom each one consults; the tests of the consultations bring their own.
    dietitian: { ask: async (_request: string) => ({ reply: "Arroz." }) },
    trainer: { ask: async (_request: string) => ({ reply: "Pierna." }) },
    physio: {
      ask: async (_request: string) => ({ reply: "Registrada.", injuryIds: [1] }),
      review: async () => ({ concerns: [] as RoutineConcern[], tokens: { input: 0, output: 0 } }),
    },
  };
}

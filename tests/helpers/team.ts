import type { DatabaseSync } from "node:sqlite";
import { createPriceResolver } from "../../src/foods/prices.ts";
import { createLogger } from "../../src/logger.ts";
import { DEFAULT_PDF_THEME } from "../../src/pdf/config.ts";
import { createPdfService, type PdfServiceDeps } from "../../src/pdf/service.ts";
import { BodyProgressSource } from "../../src/progress/body-source.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
import { CheckinsRepo } from "../../src/storage/repos/checkins-repo.ts";
import { RemindersRepo } from "../../src/storage/repos/reminders-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { DocumentsRepo } from "../../src/storage/repos/documents-repo.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { PricesRepo } from "../../src/storage/repos/prices-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../src/storage/repos/injuries-repo.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";

/** Reminders, check-ins and what they need, over a test database. */
export function proactiveStores(db: DatabaseSync, userId: number) {
  const checkins = new CheckinsRepo(db, userId);
  const measurements = new MeasurementsRepo(db, userId);
  return {
    checkins,
    measurements,
    progress: new BodyProgressSource(measurements),
    reminders: new RemindersRepo(db, userId),
    settings: new SettingsRepo(db, userId),
    marks: new DayMarksRepo(db, userId),
    spend: { beginTurn: () => {}, report: () => "" },
    exportData: () => "{}",
    emailer: null,
  };
}

/** The manager's training and injury dependencies, for tests that never reach the trainer or the physio. */
export function idleTrainingTeam(db: DatabaseSync, userId: number) {
  return {
    meals: new MealsRepo(db, userId),
    injuries: new InjuriesRepo(db, userId),
    exercises: new ExercisesRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    ...proactiveStores(db, userId),
    trainer: { ask: async () => ({ reply: "", draftPlanId: null, injuryRelated: false }) },
    physio: {
      ask: async () => ({ reply: "", injuryIds: [] }),
      review: async () => ({ concerns: [], tokens: { input: 0, output: 0 } }),
    },
  };
}

/** The real PDF service over a test database, without external price sources and with neutral colors. */
export function pdfService(db: DatabaseSync, userId: number, extra: Partial<PdfServiceDeps> = {}) {
  return createPdfService({
    plans: new PlansRepo(db, userId),
    foods: new FoodsRepo(db, userId),
    prices: createPriceResolver({ prices: new PricesRepo(db, userId), saved: null, source: null }),
    profiles: new ProfileRepo(db, userId),
    injuries: new InjuriesRepo(db, userId),
    exercises: new ExercisesRepo(db, userId),
    documents: new DocumentsRepo(db, userId),
    measurements: new MeasurementsRepo(db, userId),
    progress: new BodyProgressSource(new MeasurementsRepo(db, userId)),
    meals: new MealsRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    marks: new DayMarksRepo(db, userId),
    settings: new SettingsRepo(db, userId),
    criteria: null,
    theme: DEFAULT_PDF_THEME,
    timezone: "Europe/Madrid",
    logger: createLogger("error", () => {}),
    ...extra,
  });
}

/** What the channel handler needs for photos, /hoy and /meta, for tests that never send a photo. */
export function idlePhotoChannel(db: DatabaseSync, userId: number) {
  const unused = async (): Promise<never> => {
    throw new Error("Este test no envía fotos");
  };
  return {
    meals: new MealsRepo(db, userId),
    foods: new FoodsRepo(db, userId),
    goals: new GoalsRepo(db, userId),
    goalPhases: new GoalPhasesRepo(db, userId),
    photos: { analyze: unused },
    transcriber: null,
    dietitian: { ask: unused },
  };
}

/** What the channel handler needs for /entreno, /pdf, /hoy and photos, for tests that never use them. */
export function idleTrainingChannel(db: DatabaseSync, userId: number) {
  return {
    ...idlePhotoChannel(db, userId),
    messages: new MessageRepo(db, userId),
    plans: new PlansRepo(db, userId),
    workouts: new WorkoutsRepo(db, userId),
    ...proactiveStores(db, userId),
    pdfs: pdfService(db, userId),
    timezone: "Europe/Madrid",
  };
}

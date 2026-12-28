import { fileURLToPath } from "node:url";
import { createDietitianChat } from "./agents/dietitian/chat.ts";
import { createTrainerChat } from "./agents/trainer/chat.ts";
import { createSpecialistHandler, type SpecialistChat } from "./specialist-coach.ts";
import { createDietitian, loadDietitianKnowledge } from "./agents/dietitian/agent.ts";
import { createAgent, loadManagerKnowledge } from "./agents/manager/agent.ts";
import { createPhysio, loadPhysioKnowledge } from "./agents/physio/agent.ts";
import { createTrainer, loadTrainerKnowledge } from "./agents/trainer/agent.ts";
import { createTranslator } from "./agents/translator/agent.ts";
import { createTranscriber } from "./agents/transcriber/agent.ts";
import { resolveModel, resolveTranscriptionModel } from "./agents/shared/model.ts";
import { createSpend } from "./agents/shared/spend.ts";
import { createBackup, hasBackup } from "./backup/backup.ts";
import { createNightly } from "./backup/nightly.ts";
import { createGmailDelivery } from "./email/gmail.ts";
import { createEmailer } from "./email/service.ts";
import { exportData } from "./export.ts";
import { createProposalTracker } from "./agents/shared/proposals.ts";
import { ProposalsRepo } from "./storage/repos/proposals-repo.ts";
import { UsageRepo } from "./storage/repos/usage-repo.ts";
import type { MessageHandler } from "./channels/channel.ts";
import { createCoachHandler } from "./coach.ts";
import type { CoreConfig } from "./config.ts";
import { loadCriteria, type Criteria, type CriteriaLoad } from "./domain/criteria.ts";
import { FOOD_RULES } from "./domain/food-rules.ts";
import { loadFoodsSeed } from "./domain/foods.ts";
import { loadExercisesSeed, mergeCatalog } from "./domain/training.ts";
import { BASE_EXERCISES } from "./domain/base-exercises.ts";
import { createLookup } from "./foods/lookup.ts";
import { createOffClient } from "./foods/off.ts";
import { createBraveSearchSource } from "./web/brave.ts";
import { createOpenPricesSource, createPriceResolver } from "./foods/prices.ts";
import { translateCachedUsdaFoods } from "./foods/translation.ts";
import { fillCachedUsdaUnitWeights } from "./foods/units.ts";
import { createUsdaClient } from "./foods/usda.ts";
import type { Logger } from "./logger.ts";
import { DEFAULT_PDF_THEME, loadPdfConfig, type PdfTheme, type PdfConfigLoad } from "./pdf/config.ts";
import { createPdfService } from "./pdf/service.ts";
import { SerialQueue } from "./queue.ts";
import { createScheduler, type Scheduler, type SchedulerDeps } from "./scheduler/scheduler.ts";
import { BodyProgressSource } from "./progress/body-source.ts";
import { MeasurementsRepo } from "./storage/repos/measurements-repo.ts";
import { CheckinsRepo } from "./storage/repos/checkins-repo.ts";
import { RemindersRepo } from "./storage/repos/reminders-repo.ts";
import { DocumentsRepo } from "./storage/repos/documents-repo.ts";
import { openDatabase } from "./storage/db.ts";
import { DayMarksRepo } from "./storage/repos/day-marks-repo.ts";
import { ExercisesRepo } from "./storage/repos/exercises-repo.ts";
import { FoodPricesRepo } from "./storage/repos/food-prices-repo.ts";
import { FoodsRepo } from "./storage/repos/foods-repo.ts";
import { GoalPhasesRepo } from "./storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "./storage/repos/goals-repo.ts";
import { InjuriesRepo } from "./storage/repos/injuries-repo.ts";
import { MessageRepo, CHATS, type Chat } from "./storage/repos/message-repo.ts";
import { PlansRepo } from "./storage/repos/plans-repo.ts";
import { MealsRepo } from "./storage/repos/meals-repo.ts";
import { analyzeMealPhoto, type PhotoInput } from "./agents/dietitian/vision.ts";
import { PricesRepo } from "./storage/repos/prices-repo.ts";
import { ProfileRepo } from "./storage/repos/profile-repo.ts";
import { SettingsRepo } from "./storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "./storage/repos/workouts-repo.ts";

// knowledge/ and config/ sit next to src/ and dist/, so this works from both and from any cwd.
const knowledgeDir = fileURLToPath(new URL("../knowledge", import.meta.url));
const configFile = (name: string) => fileURLToPath(new URL(`../config/${name}`, import.meta.url));

/**
 * The professional criteria to use, or null, with a warning in the log when they are missing or invalid,
 * or when they lack the training section (an older criteria.json: nutrition works, routines wait).
 */
export function reportCriteria(load: CriteriaLoad, logger: Logger): Criteria | null {
  if (!load.ok) {
    logger.warn("criteria_unavailable", { reason: load.reason, detail: load.detail });
    return null;
  }
  if (load.criteria.training === undefined) {
    logger.warn("criteria_training_missing", {
      detail: "config/criteria.json no tiene la sección training: el entrenador no guardará rutinas ni sugerirá cargas",
    });
  }
  return load.criteria;
}

/**
 * The header and colors of the PDFs: config/pdf.json if it is valid, the neutral defaults without a
 * brand otherwise. An invalid file does not stop the bot: the log says what is wrong.
 */
export function reportPdfConfig(load: PdfConfigLoad, logger: Logger): PdfTheme {
  if (!load.ok) {
    logger.warn("pdf_config_invalid", { detail: load.detail });
    return DEFAULT_PDF_THEME;
  }
  logger.info("pdf_config", { source: load.source, brand: load.theme.brandName !== null, logo: load.theme.logoPath !== null });
  return load.theme;
}

/** The whole team (manager and specialists) over one database, behind a channel-independent handler. */
export function createCoach(opts: {
  config: CoreConfig;
  userId: number;
  logger: Logger;
  /** Profile form page for Telegram; the terminal chat has none. */
  formUrl: string | null;
}): {
  handler: MessageHandler;
  /** The chats of the trainer and the dietitian, over the same data. */
  specialists: Record<SpecialistChat, MessageHandler>;
  /** What the bot sends on its own, through the channel that `send` writes to. */
  scheduler(send: SchedulerDeps["send"]): Scheduler;
  close(): void;
} {
  const { config, userId, logger, formUrl } = opts;
  const knowledge = loadManagerKnowledge(knowledgeDir);
  const dietitianKnowledge = loadDietitianKnowledge(knowledgeDir);
  const trainerKnowledge = loadTrainerKnowledge(knowledgeDir);
  const physioKnowledge = loadPhysioKnowledge(knowledgeDir);
  const criteria = reportCriteria(loadCriteria(configFile("criteria.json")), logger);
  const db = openDatabase(config.dbPath);
  const profiles = new ProfileRepo(db, userId);
  const goalPhases = new GoalPhasesRepo(db, userId);
  const goals = new GoalsRepo(db, userId);
  const plans = new PlansRepo(db, userId);
  const meals = new MealsRepo(db, userId);
  // Every model of the team goes through the same counter: the daily limit has no way around.
  const usage = new UsageRepo(db, userId);
  const spend = createSpend({
    usage,
    dailyCallLimit: config.dailyCallLimit,
    maxTurnTokens: config.maxTurnTokens,
    timezone: config.timezone,
    now: () => new Date(),
    logger,
  });
  const metered = (agent: keyof CoreConfig["models"]) => spend.meter(agent, resolveModel(config.models[agent]));

  // The author's food list is reloaded on every start; corrections made by chat are kept.
  const foods = new FoodsRepo(db, userId);
  const seed = loadFoodsSeed(configFile("foods.seed.json"));
  if (seed.ok) {
    foods.upsertSeed(seed.foods);
    logger.info("foods_seed_loaded", { foods: seed.foods.length });
  } else {
    logger.warn("foods_seed_unavailable", { reason: seed.reason, detail: seed.detail });
  }
  // The author's exercise catalog, the same way: exercises the trainer added by chat are kept.
  const exercises = new ExercisesRepo(db, userId);
  const exercisesSeed = loadExercisesSeed(configFile("exercises.seed.json"));
  // The bot's own catalog goes under the list, so there is always one, also without the file.
  exercises.upsertSeed(mergeCatalog(BASE_EXERCISES, exercisesSeed.ok ? exercisesSeed.exercises : []));
  if (exercisesSeed.ok) {
    logger.info("exercises_seed_loaded", { exercises: exercisesSeed.exercises.length });
  } else {
    logger.warn("exercises_seed_unavailable", { reason: exercisesSeed.reason, detail: exercisesSeed.detail });
  }
  const workouts = new WorkoutsRepo(db, userId);
  const injuries = new InjuriesRepo(db, userId);
  const usda = config.usdaApiKey === null ? null : createUsdaClient({ apiKey: config.usdaApiKey });
  const off = config.offUserAgent === null ? null : createOffClient({ userAgent: config.offUserAgent });
  const priceSource = config.offUserAgent === null ? null : createOpenPricesSource({ userAgent: config.offUserAgent });
  logger.info("food_sources", { usda: usda !== null, openFoodFacts: off !== null, openPrices: priceSource !== null });
  const foodPrices = new FoodPricesRepo(db, userId);
  const prices = createPriceResolver({ prices: new PricesRepo(db, userId), saved: foodPrices, source: priceSource });
  // Only the specialists search the web, and none of them without the key.
  const webSearch = config.braveSearchApiKey === null ? null : createBraveSearchSource({ apiKey: config.braveSearchApiKey });
  logger.info("web_search", { enabled: webSearch !== null });
  // USDA names are shown in Spanish. Cached foods without one are translated in the background:
  // the start does not wait for it, and a failure only leaves those names in English until next time.
  const translator = createTranslator({ model: metered("translator"), logger });
  void translateCachedUsdaFoods({ foods, translator, logger });
  // Cached USDA foods from before the units: their portions are read once, in the background.
  if (usda !== null) void fillCachedUsdaUnitWeights({ foods, usda, logger });

  const checkins = new CheckinsRepo(db, userId);
  const measurements = new MeasurementsRepo(db, userId);
  const progress = new BodyProgressSource(measurements);

  const dietitianDeps = {
    model: metered("dietitian"),
    maxSteps: config.specialistMaxSteps,
    profiles,
    goalPhases,
    goals,
    foods,
    plans,
    meals,
    progress,
    lookup: createLookup({ foods, usda, off, translator, logger }),
    prices,
    foodPrices,
    webSearch,
    criteria,
    foodRules: FOOD_RULES,
    logger,
    timezone: config.timezone,
    now: () => new Date(),
  };
  const dietitian = createDietitian({ ...dietitianDeps, knowledge: dietitianKnowledge });

  const trainerDeps = {
    model: metered("trainer"),
    maxSteps: config.specialistMaxSteps,
    profiles,
    goalPhases,
    goals,
    plans,
    exercises,
    workouts,
    injuries,
    webSearch,
    criteria,
    logger,
    timezone: config.timezone,
    now: () => new Date(),
  };
  const trainer = createTrainer({ ...trainerDeps, knowledge: trainerKnowledge });

  const physio = createPhysio({
    model: metered("physio"),
    knowledge: physioKnowledge,
    maxSteps: config.specialistMaxSteps,
    profiles,
    plans,
    exercises,
    injuries,
    webSearch,
    logger,
    timezone: config.timezone,
    now: () => new Date(),
  });

  const histories: Record<Chat, MessageRepo> = {
    manager: new MessageRepo(db, userId),
    dietitian: new MessageRepo(db, userId, "dietitian"),
    trainer: new MessageRepo(db, userId, "trainer"),
  };
  const messages = histories.manager;
  const otherChats = (chat: Chat) => CHATS.filter((other) => other !== chat).map((other) => ({ chat: other, messages: histories[other] }));
  const settings = new SettingsRepo(db, userId);
  const reminders = new RemindersRepo(db, userId);
  reminders.ensureDefaults();
  const marks = new DayMarksRepo(db, userId);
  // The PDFs of the plans, by code: on activation and with /pdf.
  const pdfs = createPdfService({
    plans,
    foods,
    prices,
    profiles,
    injuries,
    exercises,
    documents: new DocumentsRepo(db, userId),
    measurements,
    progress,
    meals,
    workouts,
    marks,
    settings,
    criteria,
    theme: reportPdfConfig(loadPdfConfig(configFile("pdf.json")), logger),
    timezone: config.timezone,
    logger,
  });
  const emailer =
    config.email === null ? null : createEmailer({ pdfs, settings, deliver: createGmailDelivery(config.email), timezone: config.timezone, logger });
  logger.info("email", { enabled: emailer !== null });
  // One for the whole team: the turns go one at a time.
  const proposals = createProposalTracker({ repo: new ProposalsRepo(db, userId), now: () => new Date() });
  const agent = createAgent({
    proposals,
    otherChats: otherChats("manager"),
    model: metered("manager"),
    profiles,
    messages,
    goalPhases,
    goals,
    plans,
    injuries,
    exercises,
    workouts,
    meals,
    reminders,
    settings,
    checkins,
    marks,
    progress,
    measurements,
    emailer,
    dietitian,
    trainer,
    physio,
    criteria,
    knowledge,
    logger,
    maxSteps: config.maxSteps,
    historyMaxMessages: config.historyMaxMessages,
    timezone: config.timezone,
  });
  const { transcriptionModel } = config;
  const transcriber =
    transcriptionModel === null
      ? null
      : createTranscriber({ model: spend.meterTranscription("transcriber", resolveTranscriptionModel(transcriptionModel)), logger });
  logger.info("voice_notes", { enabled: transcriber !== null });
  // Photos: the vision model classifies them (LLM_VISION_MODEL, or LLM_MODEL); a meal goes straight to the dietitian.
  const photos = { analyze: (input: PhotoInput) => analyzeMealPhoto({ model: metered("vision"), logger }, input) };
  const queue = new SerialQueue();
  const handler = createCoachHandler({
    queue,
    proposals,
    spend,
    exportData: () => exportData(db, userId, new Date()),
    checkins,
    measurements,
    reminders,
    agent,
    settings,
    marks,
    goals,
    goalPhases,
    profiles,
    formUrl,
    messages,
    plans,
    workouts,
    pdfs,
    photos,
    transcriber,
    emailer,
    dietitian: { ask: (request) => dietitian.ask(request) },
    foods,
    meals,
    timezone: config.timezone,
    logger,
  });
  const chatDeps = {
    profiles, goalPhases, goals, plans, injuries, exercises, workouts, meals, marks, measurements, settings, criteria, proposals, physio,
    historyMaxMessages: config.historyMaxMessages,
    timezone: config.timezone,
    logger,
  };
  const channelDeps = { queue, proposals, spend, settings, profiles, plans, workouts, meals, foods, pdfs, photos, transcriber, timezone: config.timezone, logger };
  const specialists: Record<SpecialistChat, MessageHandler> = {
    trainer: createSpecialistHandler({
      ...channelDeps,
      chat: "trainer",
      messages: histories.trainer,
      agent: createTrainerChat({
        ...trainerDeps, ...chatDeps, chat: "trainer",
        dietitian: createDietitian({ ...dietitianDeps, readOnly: true, knowledge: loadDietitianKnowledge(knowledgeDir, "consult") }),
        knowledge: loadTrainerKnowledge(knowledgeDir, "chat"),
        messages: histories.trainer, otherChats: otherChats("trainer"),
      }),
    }),
    dietitian: createSpecialistHandler({
      ...channelDeps,
      chat: "dietitian",
      messages: histories.dietitian,
      agent: createDietitianChat({
        ...dietitianDeps, ...chatDeps, chat: "dietitian",
        trainer: createTrainer({ ...trainerDeps, readOnly: true, knowledge: loadTrainerKnowledge(knowledgeDir, "consult") }),
        knowledge: loadDietitianKnowledge(knowledgeDir, "chat"),
        messages: histories.dietitian, otherChats: otherChats("dietitian"),
      }),
    }),
  };
  const { timezone, backupDir } = config;
  const scheduler = (send: SchedulerDeps["send"]): Scheduler => {
    const own = createScheduler({ proposals, reminders, checkins, settings, messages, plans, workouts, meals, profiles, marks, reports: (range) => pdfs.periodReports(range), queue, send, timezone, logger });
    if (backupDir === null) return own;
    const nightly = createNightly({
      backup: (date) => createBackup({ db, dir: backupDir, configDir: configFile(".") }, date),
      hasBackup: (date) => hasBackup(backupDir, date),
      usage, settings, queue, send, timezone, logger,
    });
    return {
      start: () => (own.start(), nightly.start()),
      stop: async () => void (await Promise.all([own.stop(), nightly.stop()])),
      tick: async () => void (await Promise.all([own.tick(), nightly.tick()])),
    };
  };
  return { handler, specialists, scheduler, close: () => db.close() };
}

import { fileURLToPath } from "node:url";
import { createAgent, loadManagerKnowledge } from "./agents/manager/agent.ts";
import { resolveModel } from "./agents/shared/model.ts";
import { TelegramChannel } from "./channels/telegram.ts";
import { createCoachHandler } from "./coach.ts";
import { ConfigError, loadConfig, type Config } from "./config.ts";
import { writeHeartbeat } from "./health.ts";
import { createLogger } from "./logger.ts";
import { installShutdown } from "./shutdown.ts";
import { openDatabase } from "./storage/db.ts";
import { MessageRepo } from "./storage/repos/message-repo.ts";
import { ProfileRepo } from "./storage/repos/profile-repo.ts";
import { SettingsRepo } from "./storage/repos/settings-repo.ts";
import { GoalPhasesRepo } from "./storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "./storage/repos/goals-repo.ts";
import { loadCriteria } from "./domain/criteria.ts";
import { loadFoodsSeed } from "./domain/foods.ts";
import { createDietitian, loadDietitianKnowledge } from "./agents/dietitian/agent.ts";
import { createLookup } from "./foods/lookup.ts";
import { createOffClient } from "./foods/off.ts";
import { createOpenPricesSource, createPriceResolver } from "./foods/prices.ts";
import { createUsdaClient } from "./foods/usda.ts";
import { FoodsRepo } from "./storage/repos/foods-repo.ts";
import { PlansRepo } from "./storage/repos/plans-repo.ts";
import { PricesRepo } from "./storage/repos/prices-repo.ts";
import { applyProcessTimezone } from "./timezone.ts";

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigError) {
      process.stderr.write(`${error.message}. Revisa el archivo .env (plantilla: .env.example).\n`);
      process.exit(1);
    }
    throw error;
  }
}

const config = readConfig();
applyProcessTimezone(config.timezone);
const logger = createLogger(config.logLevel);

// knowledge/ and config/ sit next to src/ and dist/, so this works from both and from any cwd.
const knowledgeDir = fileURLToPath(new URL("../knowledge", import.meta.url));
const configFile = (name: string) => fileURLToPath(new URL(`../config/${name}`, import.meta.url));
const knowledge = loadManagerKnowledge(knowledgeDir);
const dietitianKnowledge = loadDietitianKnowledge(knowledgeDir);
const criteria = loadCriteria(configFile("criteria.json"));
if (!criteria.ok) {
  logger.warn("criteria_unavailable", { reason: criteria.reason, detail: criteria.detail });
}
const userId = config.telegramAllowedUserId;
const db = openDatabase(config.dbPath);
const profiles = new ProfileRepo(db, userId);
const goalPhases = new GoalPhasesRepo(db, userId);
const plans = new PlansRepo(db, userId);

// The author's food list is reloaded on every start; corrections made by chat are kept.
const foods = new FoodsRepo(db, userId);
const seed = loadFoodsSeed(configFile("foods.seed.json"));
if (seed.ok) {
  foods.upsertSeed(seed.foods);
  logger.info("foods_seed_loaded", { foods: seed.foods.length });
} else {
  logger.warn("foods_seed_unavailable", { reason: seed.reason, detail: seed.detail });
}
const usda = config.usdaApiKey === null ? null : createUsdaClient({ apiKey: config.usdaApiKey });
const off = config.offUserAgent === null ? null : createOffClient({ userAgent: config.offUserAgent });
const priceSource = config.offUserAgent === null ? null : createOpenPricesSource({ userAgent: config.offUserAgent });
logger.info("food_sources", { usda: usda !== null, openFoodFacts: off !== null, openPrices: priceSource !== null });

const goals = new GoalsRepo(db, userId);
const dietitian = createDietitian({
  model: resolveModel(config.models.dietitian),
  knowledge: dietitianKnowledge,
  maxSteps: config.specialistMaxSteps,
  profiles,
  goalPhases,
  goals,
  foods,
  plans,
  lookup: createLookup({ foods, usda, off, logger }),
  prices: createPriceResolver({ prices: new PricesRepo(db, userId), source: priceSource }),
  criteria: criteria.ok ? criteria.criteria : null,
  logger,
  timezone: config.timezone,
  now: () => new Date(),
});

const agent = createAgent({
  model: resolveModel(config.models.manager),
  profiles,
  messages: new MessageRepo(db, userId),
  goalPhases,
  goals,
  plans,
  dietitian,
  criteria: criteria.ok ? criteria.criteria : null,
  knowledge,
  logger,
  maxSteps: config.maxSteps,
  historyMaxMessages: config.historyMaxMessages,
  timezone: config.timezone,
});
const handler = createCoachHandler({ agent, settings: new SettingsRepo(db, userId), logger });

const channel = new TelegramChannel({
  token: config.telegramBotToken,
  allowedUserId: config.telegramAllowedUserId,
  logger,
  onPoll: () => writeHeartbeat(config.heartbeatPath),
});

installShutdown(process, () => channel.stop(), logger);

logger.info("starting", { timezone: config.timezone, models: config.models });
try {
  await channel.start(handler);
  logger.info("stopped");
} catch (error) {
  logger.error("fatal", {
    error: error instanceof Error ? error.name : typeof error,
    detail: error instanceof Error ? error.message : undefined,
  });
  process.exitCode = 1;
} finally {
  db.close();
}

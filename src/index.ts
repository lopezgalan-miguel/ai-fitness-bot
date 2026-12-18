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

// knowledge/ sits next to src/ and dist/, so this works from both and from any cwd.
const knowledge = loadManagerKnowledge(fileURLToPath(new URL("../knowledge", import.meta.url)));
const criteria = loadCriteria(fileURLToPath(new URL("../config/criteria.json", import.meta.url)));
if (!criteria.ok) {
  logger.warn("criteria_unavailable", { reason: criteria.reason, detail: criteria.detail });
}
const db = openDatabase(config.dbPath);
const profiles = new ProfileRepo(db, config.telegramAllowedUserId);
const agent = createAgent({
  model: resolveModel(config.models.manager),
  profiles,
  messages: new MessageRepo(db, config.telegramAllowedUserId),
  goalPhases: new GoalPhasesRepo(db, config.telegramAllowedUserId),
  goals: new GoalsRepo(db, config.telegramAllowedUserId),
  criteria: criteria.ok ? criteria.criteria : null,
  knowledge,
  logger,
  maxSteps: config.maxSteps,
  historyMaxMessages: config.historyMaxMessages,
  timezone: config.timezone,
});
const handler = createCoachHandler({ agent, settings: new SettingsRepo(db, config.telegramAllowedUserId), logger });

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

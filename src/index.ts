import { createCoach } from "./app.ts";
import { TelegramChannel } from "./channels/telegram.ts";
import { ConfigError, loadConfig, type Config } from "./config.ts";
import { writeHeartbeat } from "./health.ts";
import { createLogger } from "./logger.ts";
import { installShutdown } from "./shutdown.ts";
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
const coach = createCoach({ config, userId: config.telegramAllowedUserId, logger, formUrl: config.profileFormUrl });

const channel = new TelegramChannel({
  token: config.telegramBotToken,
  allowedUserId: config.telegramAllowedUserId,
  logger,
  onPoll: () => writeHeartbeat(config.heartbeatPath),
});

installShutdown(process, () => channel.stop(), logger);

logger.info("starting", { timezone: config.timezone, models: config.models });
try {
  await channel.start(coach.handler);
  logger.info("stopped");
} catch (error) {
  logger.error("fatal", {
    error: error instanceof Error ? error.name : typeof error,
    detail: error instanceof Error ? error.message : undefined,
  });
  process.exitCode = 1;
} finally {
  coach.close();
}

// Terminal chat for development: the same team as the Telegram bot, without Telegram.
// Run with `npm run chat`. It is not part of the Docker image.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createCoach } from "./app.ts";
import { ConsoleChannel } from "./channels/console.ts";
import { ConfigError, loadChatConfig, type CoreConfig } from "./config.ts";
import { createLogger } from "./logger.ts";
import { applyProcessTimezone } from "./timezone.ts";

/** A fixed, fictitious user: the chat never touches the bot's real data. */
const CHAT_USER_ID = 1;

function readConfig(): CoreConfig {
  try {
    return loadChatConfig(process.env);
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
mkdirSync(dirname(config.dbPath), { recursive: true });
// Logs go to a file next to the database, so they do not get in the way of the conversation.
const logFile = config.dbPath.replace(/\.sqlite$/, "") + ".log";
const logger = createLogger(config.logLevel, (line) => appendFileSync(logFile, line));
const coach = createCoach({ config, userId: CHAT_USER_ID, logger, formUrl: null });
process.stdout.write(`Base de datos: ${config.dbPath}. Registro: ${logFile}.\n`);

const channel = new ConsoleChannel({
  input: process.stdin,
  output: process.stdout,
  userId: CHAT_USER_ID,
  documentDir: dirname(config.dbPath),
});
const scheduler = coach.scheduler((message) => channel.send(CHAT_USER_ID, message));
process.once("SIGINT", () => void channel.stop());
try {
  scheduler.start();
  await channel.start(coach.handler);
} finally {
  await scheduler.stop();
  coach.close();
}

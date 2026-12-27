// Terminal chat for development: the same team as the Telegram bot, without Telegram.
// Run with `npm run chat`, or `npm run chat -- entrenador` (or `nutricionista`) for a specialist's chat,
// over the same database. It is not part of the Docker image.
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createCoach } from "./app.ts";
import { ConsoleChannel } from "./channels/console.ts";
import { ConfigError, loadChatConfig, type CoreConfig } from "./config.ts";
import { createLogger } from "./logger.ts";
import { runCoach } from "./run.ts";
import { applyProcessTimezone } from "./timezone.ts";

/** Who to talk to: the main chat without an argument. */
const WHO = { principal: null, entrenador: "trainer", nutricionista: "dietitian" } as const;
const who = process.argv[2] ?? "principal";
if (!Object.hasOwn(WHO, who)) {
  process.stderr.write(`No conozco a «${who}». Elige entre: ${Object.keys(WHO).join(", ")}.\n`);
  process.exit(1);
}
const specialist = WHO[who as keyof typeof WHO];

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
process.stdout.write(`Hablas con: ${who}. Base de datos: ${config.dbPath}. Registro: ${logFile}.\n`);

const channel = new ConsoleChannel({
  input: process.stdin,
  output: process.stdout,
  userId: CHAT_USER_ID,
  documentDir: dirname(config.dbPath),
});
const running = runCoach({ coach: specialist === null ? coach : { ...coach, handler: coach.specialists[specialist] }, channel, chatId: CHAT_USER_ID });
process.once("SIGINT", () => void running.stop());
await running.done;

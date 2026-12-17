import { z } from "zod";
import { DEFAULT_HEARTBEAT_PATH } from "./health.ts";
import { isValidTimezone } from "./timezone.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

export type Config = {
  telegramBotToken: string;
  telegramAllowedUserId: number;
  logLevel: LogLevel;
  timezone: string;
  heartbeatPath: string;
};

/** An empty variable in `.env` (`LOG_LEVEL=`) counts as unset. */
const emptyAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const envSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().trim().min(1),
  TELEGRAM_ALLOWED_USER_ID: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)),
  LOG_LEVEL: z.preprocess(emptyAsUnset, z.enum(LOG_LEVELS).default("info")),
  TZ: z.preprocess(emptyAsUnset, z.string().refine(isValidTimezone).default("Europe/Madrid")),
  HEARTBEAT_PATH: z.preprocess(
    emptyAsUnset,
    z.string().default(DEFAULT_HEARTBEAT_PATH),
  ),
});

/** Invalid environment. The message names the variables, never their values. */
export class ConfigError extends Error {
  readonly variables: string[];

  constructor(variables: string[]) {
    super(`Variables de entorno ausentes o no válidas: ${variables.join(", ")}`);
    this.name = "ConfigError";
    this.variables = variables;
  }
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    const variables = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(variables);
  }
  const parsed = result.data;
  return {
    telegramBotToken: parsed.TELEGRAM_BOT_TOKEN,
    telegramAllowedUserId: parsed.TELEGRAM_ALLOWED_USER_ID,
    logLevel: parsed.LOG_LEVEL,
    timezone: parsed.TZ,
    heartbeatPath: parsed.HEARTBEAT_PATH,
  };
}

import { z } from "zod";
import { DEFAULT_HEARTBEAT_PATH } from "./health.ts";
import { isValidTimezone } from "./timezone.ts";
import { PROVIDER_KEY_ENV, providerOf, transcribes } from "./agents/shared/model.ts";

export const LOG_LEVELS = ["debug", "info", "warn", "error"] as const;
export type LogLevel = (typeof LOG_LEVELS)[number];

/** Everything but the channel: what the terminal chat also needs. */
export type CoreConfig = {
  logLevel: LogLevel;
  timezone: string;
  heartbeatPath: string;
  /** `provider:model` per agent; each falls back to LLM_MODEL. The translator is meant for a small model. */
  models: { manager: string; dietitian: string; trainer: string; physio: string; translator: string; vision: string };
  /** `provider:model` for the voice notes. Optional: without it, the bot does not listen to them. */
  transcriptionModel: string | null;
  /** Optional: without it, nothing goes out by email. */
  email: EmailConfig | null;
  dbPath: string;
  maxSteps: number;
  /** Steps of a specialist per request: composing a weekly plan takes several tool calls. */
  specialistMaxSteps: number;
  historyMaxMessages: number;
  /** Optional: without it, USDA is skipped. */
  usdaApiKey: string | null;
  /** Optional: without it, no agent can search the web. */
  braveSearchApiKey: string | null;
  /** Optional: without it, Open Food Facts and Open Prices are skipped. */
  offUserAgent: string | null;
  /** Calls to the models per day, among all the agents. */
  dailyCallLimit: number;
  /** Tokens per message of the user, among all the agents. */
  maxTurnTokens: number;
  /** Where the nightly copies go; null: none are made (the terminal chat). */
  backupDir: string | null;
};

/** The Gmail account that sends the plans and the progress, and the address they go to. */
export type EmailConfig = { user: string; appPassword: string; to: string };

export type Config = CoreConfig & {
  telegramBotToken: string;
  telegramAllowedUserId: number;
  /** The specialists' own bots. Optional: without a token, that specialist only works behind the main one. */
  specialistBotTokens: { trainer: string | null; dietitian: string | null };
  /** HTTPS page of the profile form (Telegram Mini App). Optional: without it, only the .txt is offered. */
  profileFormUrl: string | null;
};

/** An empty variable in `.env` (`LOG_LEVEL=`) counts as unset. */
const emptyAsUnset = (value: unknown): unknown => (value === "" ? undefined : value);

const positiveInt = (min: number, fallback: number) =>
  z.preprocess(
    emptyAsUnset,
    z
      .string()
      .regex(/^\d+$/)
      .transform(Number)
      .pipe(z.number().int().min(min))
      .default(fallback),
  );

const modelId = z.string().refine((id) => providerOf(id) !== null);

const telegramSchema = z.object({
  TELEGRAM_BOT_TOKEN: z.string().trim().min(1),
  TELEGRAM_BOT_TOKEN_TRAINER: z.preprocess(emptyAsUnset, z.string().trim().min(1).optional()),
  TELEGRAM_BOT_TOKEN_DIETITIAN: z.preprocess(emptyAsUnset, z.string().trim().min(1).optional()),
  TELEGRAM_ALLOWED_USER_ID: z
    .string()
    .regex(/^[1-9]\d*$/)
    .transform(Number)
    .pipe(z.number().int().positive().max(Number.MAX_SAFE_INTEGER)),
  BACKUP_DIR: z.preprocess(emptyAsUnset, z.string().default("copias")),
  PROFILE_FORM_URL: z.preprocess(emptyAsUnset, z.url({ protocol: /^https$/ }).optional()),
});

const coreSchema = z.object({
  LOG_LEVEL: z.preprocess(emptyAsUnset, z.enum(LOG_LEVELS).default("info")),
  TZ: z.preprocess(emptyAsUnset, z.string().refine(isValidTimezone).default("Europe/Madrid")),
  HEARTBEAT_PATH: z.preprocess(
    emptyAsUnset,
    z.string().default(DEFAULT_HEARTBEAT_PATH),
  ),
  LLM_MODEL: modelId,
  LLM_MODEL_MANAGER: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_MODEL_DIETITIAN: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_MODEL_TRAINER: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_MODEL_PHYSIO: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_MODEL_TRANSLATOR: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_VISION_MODEL: z.preprocess(emptyAsUnset, modelId.optional()),
  LLM_TRANSCRIPTION_MODEL: z.preprocess(emptyAsUnset, z.string().refine(transcribes).optional()),
  GMAIL_USER: z.preprocess(emptyAsUnset, z.email().optional()),
  // Google shows it in four groups of four letters: the spaces are not part of it.
  GMAIL_APP_PASSWORD: z.preprocess(emptyAsUnset, z.string().transform((v) => v.replace(/\s/g, "")).pipe(z.string().regex(/^[a-z]{16}$/)).optional()),
  EMAIL_TO: z.preprocess(emptyAsUnset, z.email().optional()),
  DB_PATH: z.preprocess(emptyAsUnset, z.string().default("data/coach.sqlite")),
  MAX_STEPS: positiveInt(1, 8),
  SPECIALIST_MAX_STEPS: positiveInt(4, 20),
  USDA_API_KEY: z.preprocess(emptyAsUnset, z.string().trim().min(1).optional()),
  BRAVE_SEARCH_API_KEY: z.preprocess(emptyAsUnset, z.string().trim().min(1).optional()),
  OFF_USER_AGENT: z.preprocess(emptyAsUnset, z.string().trim().regex(/^\S+\/\S+/, "Formato App/versión (contacto)").optional()),
  HISTORY_MAX_MESSAGES: positiveInt(10, 30),
  DAILY_CALL_LIMIT: positiveInt(1, 200),
  MAX_TURN_TOKENS: positiveInt(10_000, 3_000_000),
});

/** The API key of every provider in use must be set; the provider package reads it from the environment. */
function missingProviderKeys(
  env: Record<string, string | undefined>,
  models: (string | undefined)[],
): string[] {
  const keys = new Set<string>();
  for (const model of models) {
    const provider = model === undefined ? null : providerOf(model);
    if (provider === null) continue;
    const keyVar = PROVIDER_KEY_ENV[provider];
    if (!env[keyVar]?.trim()) keys.add(keyVar);
  }
  return [...keys];
}

/** Invalid environment. The message names the variables, never their values. */
export class ConfigError extends Error {
  readonly variables: string[];

  constructor(variables: string[]) {
    super(`Variables de entorno ausentes o no válidas: ${variables.join(", ")}`);
    this.name = "ConfigError";
    this.variables = variables;
  }
}

function parse<T extends z.ZodType>(schema: T, env: Record<string, string | undefined>): z.output<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    const variables = [...new Set(result.error.issues.map((issue) => String(issue.path[0])))];
    throw new ConfigError(variables);
  }
  return result.data;
}

/** The account and its password go together; without EMAIL_TO, the user writes to themselves. */
function emailConfig({ GMAIL_USER: user, GMAIL_APP_PASSWORD: appPassword, EMAIL_TO: to }: z.output<typeof coreSchema>): EmailConfig | null {
  if (user === undefined && appPassword === undefined) return null;
  if (user === undefined) throw new ConfigError(["GMAIL_USER"]);
  if (appPassword === undefined) throw new ConfigError(["GMAIL_APP_PASSWORD"]);
  return { user, appPassword, to: to ?? user };
}

function toCoreConfig(env: Record<string, string | undefined>, parsed: z.output<typeof coreSchema>, dbPath: string, backupDir: string | null): CoreConfig {
  const models = {
    manager: parsed.LLM_MODEL_MANAGER ?? parsed.LLM_MODEL,
    dietitian: parsed.LLM_MODEL_DIETITIAN ?? parsed.LLM_MODEL,
    trainer: parsed.LLM_MODEL_TRAINER ?? parsed.LLM_MODEL,
    physio: parsed.LLM_MODEL_PHYSIO ?? parsed.LLM_MODEL,
    translator: parsed.LLM_MODEL_TRANSLATOR ?? parsed.LLM_MODEL,
    vision: parsed.LLM_VISION_MODEL ?? parsed.LLM_MODEL,
  };
  const missingKeys = missingProviderKeys(env, [parsed.LLM_MODEL, ...Object.values(models), parsed.LLM_TRANSCRIPTION_MODEL]);
  if (missingKeys.length > 0) throw new ConfigError(missingKeys);
  return {
    logLevel: parsed.LOG_LEVEL,
    timezone: parsed.TZ,
    heartbeatPath: parsed.HEARTBEAT_PATH,
    models,
    transcriptionModel: parsed.LLM_TRANSCRIPTION_MODEL ?? null,
    email: emailConfig(parsed),
    dbPath,
    maxSteps: parsed.MAX_STEPS,
    specialistMaxSteps: parsed.SPECIALIST_MAX_STEPS,
    historyMaxMessages: parsed.HISTORY_MAX_MESSAGES,
    usdaApiKey: parsed.USDA_API_KEY ?? null,
    braveSearchApiKey: parsed.BRAVE_SEARCH_API_KEY ?? null,
    offUserAgent: parsed.OFF_USER_AGENT ?? null,
    dailyCallLimit: parsed.DAILY_CALL_LIMIT,
    maxTurnTokens: parsed.MAX_TURN_TOKENS,
    backupDir,
  };
}

export function loadConfig(env: Record<string, string | undefined>): Config {
  const parsed = parse(coreSchema.extend(telegramSchema.shape), env);
  const { TELEGRAM_BOT_TOKEN: main, TELEGRAM_BOT_TOKEN_TRAINER: trainer, TELEGRAM_BOT_TOKEN_DIETITIAN: dietitian } = parsed;
  // Telegram admits one reader per token: two bots with the same one would throw each other out.
  const repeated = [
    ...(trainer !== undefined && trainer === main ? ["TELEGRAM_BOT_TOKEN_TRAINER"] : []),
    ...(dietitian !== undefined && (dietitian === main || dietitian === trainer) ? ["TELEGRAM_BOT_TOKEN_DIETITIAN"] : []),
  ];
  if (repeated.length > 0) throw new ConfigError(repeated.map((name) => `${name} (repite el token de otro bot)`));
  return {
    telegramBotToken: main,
    specialistBotTokens: { trainer: trainer ?? null, dietitian: dietitian ?? null },
    telegramAllowedUserId: parsed.TELEGRAM_ALLOWED_USER_ID,
    profileFormUrl: parsed.PROFILE_FORM_URL ?? null,
    ...toCoreConfig(env, parsed, parsed.DB_PATH, parsed.BACKUP_DIR),
  };
}

/** Terminal chat for development: no Telegram, and its own database unless CHAT_DB_PATH says otherwise. */
export function loadChatConfig(env: Record<string, string | undefined>): CoreConfig {
  const parsed = parse(coreSchema.extend({ CHAT_DB_PATH: z.preprocess(emptyAsUnset, z.string().default("data/chat.sqlite")) }), env);
  return toCoreConfig(env, parsed, parsed.CHAT_DB_PATH, null);
}

import { describe, expect, it } from "vitest";
import { ConfigError, loadChatConfig, loadConfig } from "../src/config.ts";

const validEnv = {
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_ALLOWED_USER_ID: "111111111",
  LLM_MODEL: "anthropic:claude-sonnet-5-5",
  ANTHROPIC_API_KEY: "test-key",
};

function configErrorOf(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error("loadConfig no lanzó ConfigError");
}

describe("loadConfig", () => {
  it("parses a valid environment and applies defaults", () => {
    expect(loadConfig(validEnv)).toEqual({
      specialistBotTokens: { trainer: null, dietitian: null },
      telegramBotToken: "test-token",
      telegramAllowedUserId: 111111111,
      profileFormUrl: null,
      logLevel: "info",
      timezone: "Europe/Madrid",
      heartbeatPath: "/tmp/ai-fitness-bot.heartbeat",
      models: {
        manager: "anthropic:claude-sonnet-5-5",
        dietitian: "anthropic:claude-sonnet-5-5",
        trainer: "anthropic:claude-sonnet-5-5",
        physio: "anthropic:claude-sonnet-5-5",
        translator: "anthropic:claude-sonnet-5-5",
        vision: "anthropic:claude-sonnet-5-5",
      },
      transcriptionModel: null,
      email: null,
      dbPath: "data/coach.sqlite",
      maxSteps: 8,
      specialistMaxSteps: 20,
      historyMaxMessages: 30,
      usdaApiKey: null,
      braveSearchApiKey: null,
      offUserAgent: null,
      dailyCallLimit: 200,
      maxTurnTokens: 3_000_000,
      backupDir: "copias",
    });
  });

  it("reads the limits and the folder of the copies (phase 8); the terminal chat makes none", () => {
    const env = { ...validEnv, DAILY_CALL_LIMIT: "50", MAX_TURN_TOKENS: "200000", BACKUP_DIR: "/otra" };
    expect(loadConfig(env)).toMatchObject({ dailyCallLimit: 50, maxTurnTokens: 200_000, backupDir: "/otra" });
    expect(loadConfig({ ...validEnv, DAILY_CALL_LIMIT: "" }).dailyCallLimit).toBe(200);
    expect(() => loadConfig({ ...validEnv, DAILY_CALL_LIMIT: "0" })).toThrow(/DAILY_CALL_LIMIT/);
    expect(loadChatConfig(env)).toMatchObject({ dailyCallLimit: 50, backupDir: null });
  });

  it("reads the email account, whose password comes with spaces, and writes to it unless told otherwise", () => {
    const env = { ...validEnv, GMAIL_USER: "bot@example.org", GMAIL_APP_PASSWORD: "abcd efgh ijkl mnop" };
    expect(loadConfig(env).email).toEqual({ user: "bot@example.org", appPassword: "abcdefghijklmnop", to: "bot@example.org" });
    expect(loadConfig({ ...env, EMAIL_TO: "otra@example.org" }).email?.to).toBe("otra@example.org");
    expect(configErrorOf({ ...env, GMAIL_APP_PASSWORD: "" }).variables).toEqual(["GMAIL_APP_PASSWORD"]);
    expect(configErrorOf({ ...env, GMAIL_USER: "" }).variables).toEqual(["GMAIL_USER"]);
    expect(configErrorOf({ ...env, GMAIL_APP_PASSWORD: "mi-clave-normal" }).variables).toEqual(["GMAIL_APP_PASSWORD"]);
  });

  it("reads the food sources and the specialists' step limit (phase 2)", () => {
    const config = loadConfig({
      ...validEnv,
      USDA_API_KEY: "test-usda-key",
      OFF_USER_AGENT: "MiBot/1.0 (contacto@example.com)",
      SPECIALIST_MAX_STEPS: "12",
    });
    expect([config.usdaApiKey, config.offUserAgent, config.specialistMaxSteps]).toEqual([
      "test-usda-key",
      "MiBot/1.0 (contacto@example.com)",
      12,
    ]);
    expect(() => loadConfig({ ...validEnv, OFF_USER_AGENT: "sin formato" })).toThrow(/OFF_USER_AGENT/);
    expect(() => loadConfig({ ...validEnv, SPECIALIST_MAX_STEPS: "2" })).toThrow(/SPECIALIST_MAX_STEPS/);
  });

  it("reads the web search key (phase 6), and an empty one as unset", () => {
    expect(loadConfig({ ...validEnv, BRAVE_SEARCH_API_KEY: "test-brave-key" }).braveSearchApiKey).toBe("test-brave-key");
    expect(loadConfig({ ...validEnv, BRAVE_SEARCH_API_KEY: "" }).braveSearchApiKey).toBeNull();
  });

  it("treats empty optional variables as unset", () => {
    const config = loadConfig({ ...validEnv, LOG_LEVEL: "", TZ: "" });
    expect(config.logLevel).toBe("info");
    expect(config.timezone).toBe("Europe/Madrid");
  });

  it("accepts an explicit log level", () => {
    expect(loadConfig({ ...validEnv, LOG_LEVEL: "debug" }).logLevel).toBe("debug");
  });

  it("rejects a missing bot token", () => {
    const { TELEGRAM_BOT_TOKEN: _omit, ...env } = validEnv;
    expect(configErrorOf(env).variables).toEqual(["TELEGRAM_BOT_TOKEN"]);
  });

  it("rejects an empty bot token", () => {
    expect(configErrorOf({ ...validEnv, TELEGRAM_BOT_TOKEN: "  " }).variables).toEqual([
      "TELEGRAM_BOT_TOKEN",
    ]);
  });

  it.each(["abc", "0", "-5", "1.5", "", "12abc"])(
    "rejects TELEGRAM_ALLOWED_USER_ID=%j",
    (value) => {
      expect(configErrorOf({ ...validEnv, TELEGRAM_ALLOWED_USER_ID: value }).variables).toEqual([
        "TELEGRAM_ALLOWED_USER_ID",
      ]);
    },
  );

  it("rejects an unknown time zone", () => {
    expect(configErrorOf({ ...validEnv, TZ: "Nowhere/Bogus" }).variables).toEqual(["TZ"]);
  });

  it("accepts any IANA time zone", () => {
    expect(loadConfig({ ...validEnv, TZ: "America/Bogota" }).timezone).toBe("America/Bogota");
  });

  it("rejects an unknown log level", () => {
    expect(configErrorOf({ ...validEnv, LOG_LEVEL: "verbose" }).variables).toEqual(["LOG_LEVEL"]);
  });

  it("lists every invalid variable at once", () => {
    expect(configErrorOf({ LOG_LEVEL: "verbose" }).variables.sort()).toEqual([
      "LLM_MODEL",
      "LOG_LEVEL",
      "TELEGRAM_ALLOWED_USER_ID",
      "TELEGRAM_BOT_TOKEN",
    ]);
  });

  it("never includes variable values in the error message", () => {
    const secret = "123456:SECRET-VALUE";
    const error = configErrorOf({ ...validEnv, TELEGRAM_BOT_TOKEN: secret, TELEGRAM_ALLOWED_USER_ID: secret });
    expect(error.message).not.toContain("SECRET-VALUE");
    expect(error.message).toContain("TELEGRAM_ALLOWED_USER_ID");
  });

  describe("language model", () => {
    it.each(["", "claude-sonnet-5-5", "anthropic:", ":claude", "mistral:large"])(
      "rejects LLM_MODEL=%j",
      (value) => {
        expect(configErrorOf({ ...validEnv, LLM_MODEL: value }).variables).toEqual(["LLM_MODEL"]);
      },
    );

    it.each([
      ["openai:gpt-test", "OPENAI_API_KEY"],
      ["google:gemini-test", "GOOGLE_GENERATIVE_AI_API_KEY"],
      ["anthropic:claude-test", "ANTHROPIC_API_KEY"],
    ])("requires the key of the chosen provider for %s", (model, keyVar) => {
      const env: Record<string, string> = { ...validEnv, LLM_MODEL: model };
      delete env.ANTHROPIC_API_KEY;
      expect(configErrorOf(env).variables).toEqual([keyVar]);
    });

    it("accepts another provider when its key is present", () => {
      const config = loadConfig({ ...validEnv, LLM_MODEL: "openai:gpt-test", OPENAI_API_KEY: "k" });
      expect(config.models.manager).toBe("openai:gpt-test");
    });

    it("uses its own vision model and requires that provider's key too", () => {
      const env = { ...validEnv, LLM_VISION_MODEL: "google:gemini-test" };
      expect(configErrorOf(env).variables).toEqual(["GOOGLE_GENERATIVE_AI_API_KEY"]);
      const config = loadConfig({ ...env, GOOGLE_GENERATIVE_AI_API_KEY: "k" });
      expect(config.models.vision).toBe("google:gemini-test");
    });

    it("has no model for the audios unless one is set, with its key and from a provider that transcribes", () => {
      expect(loadConfig({ ...validEnv, LLM_TRANSCRIPTION_MODEL: "" }).transcriptionModel).toBeNull();
      const env = { ...validEnv, LLM_TRANSCRIPTION_MODEL: "google:gemini-test" };
      expect(configErrorOf(env).variables).toEqual(["GOOGLE_GENERATIVE_AI_API_KEY"]);
      expect(loadConfig({ ...env, GOOGLE_GENERATIVE_AI_API_KEY: "k" }).transcriptionModel).toBe("google:gemini-test");
      expect(configErrorOf({ ...validEnv, LLM_TRANSCRIPTION_MODEL: "anthropic:claude-test" }).variables).toEqual(["LLM_TRANSCRIPTION_MODEL"]);
    });

    it("lets each agent override LLM_MODEL", () => {
      const config = loadConfig({
        ...validEnv,
        LLM_MODEL_MANAGER: "anthropic:claude-haiku-5-5",
        LLM_MODEL_TRAINER: "openai:gpt-test",
        LLM_MODEL_PHYSIO: "openai:gpt-physio",
        LLM_MODEL_TRANSLATOR: "anthropic:claude-haiku-5-5",
        OPENAI_API_KEY: "k",
      });
      expect(config.models).toEqual({
        manager: "anthropic:claude-haiku-5-5",
        dietitian: "anthropic:claude-sonnet-5-5",
        trainer: "openai:gpt-test",
        physio: "openai:gpt-physio",
        translator: "anthropic:claude-haiku-5-5",
        vision: "anthropic:claude-sonnet-5-5",
      });
    });

    it.each(["LLM_MODEL_MANAGER", "LLM_MODEL_DIETITIAN", "LLM_MODEL_TRAINER", "LLM_MODEL_PHYSIO", "LLM_MODEL_TRANSLATOR"])(
      "validates %s and the key of its provider",
      (variable) => {
        expect(configErrorOf({ ...validEnv, [variable]: "mistral:large" }).variables).toEqual([variable]);
        expect(configErrorOf({ ...validEnv, [variable]: "google:gemini-test" }).variables).toEqual([
          "GOOGLE_GENERATIVE_AI_API_KEY",
        ]);
      },
    );

    it.each(["0", "-1", "abc", "1.5"])("rejects MAX_STEPS=%j", (value) => {
      expect(configErrorOf({ ...validEnv, MAX_STEPS: value }).variables).toEqual(["MAX_STEPS"]);
    });

    it.each(["0", "3", "x"])("rejects HISTORY_MAX_MESSAGES=%j", (value) => {
      expect(configErrorOf({ ...validEnv, HISTORY_MAX_MESSAGES: value }).variables).toEqual([
        "HISTORY_MAX_MESSAGES",
      ]);
    });

    it("reads DB_PATH, MAX_STEPS and HISTORY_MAX_MESSAGES", () => {
      const config = loadConfig({
        ...validEnv,
        DB_PATH: "/app/data/test.sqlite",
        MAX_STEPS: "5",
        HISTORY_MAX_MESSAGES: "40",
      });
      expect([config.dbPath, config.maxSteps, config.historyMaxMessages]).toEqual([
        "/app/data/test.sqlite",
        5,
        40,
      ]);
    });
  });
});

describe("loadChatConfig (terminal chat for development)", () => {
  it("needs no Telegram variables and uses its own database by default", () => {
    const config = loadChatConfig({ LLM_MODEL: "anthropic:claude-sonnet-5-5", ANTHROPIC_API_KEY: "test-key" });
    expect(config.dbPath).toBe("data/chat.sqlite");
    expect(config.models.manager).toBe("anthropic:claude-sonnet-5-5");
    expect(config).not.toHaveProperty("telegramBotToken");
  });

  it("still requires the language model and its key", () => {
    expect(() => loadChatConfig({})).toThrow(ConfigError);
    expect(() => loadChatConfig({ LLM_MODEL: "anthropic:claude-sonnet-5-5" })).toThrow(/ANTHROPIC_API_KEY/);
  });

  it("lets CHAT_DB_PATH choose the database", () => {
    const config = loadChatConfig({ LLM_MODEL: "anthropic:claude-sonnet-5-5", ANTHROPIC_API_KEY: "k", CHAT_DB_PATH: "/tmp/x.sqlite" });
    expect(config.dbPath).toBe("/tmp/x.sqlite");
  });
});

describe("PROFILE_FORM_URL", () => {
  it("is optional and must be HTTPS, as Telegram requires for a Mini App", () => {
    expect(loadConfig(validEnv).profileFormUrl).toBeNull();
    expect(loadConfig({ ...validEnv, PROFILE_FORM_URL: "https://example.org/perfil.html" }).profileFormUrl).toBe(
      "https://example.org/perfil.html",
    );
    expect(configErrorOf({ ...validEnv, PROFILE_FORM_URL: "http://example.org/perfil.html" }).variables).toEqual(["PROFILE_FORM_URL"]);
  });

  it("is not used by the terminal chat", () => {
    expect(loadChatConfig({ LLM_MODEL: "anthropic:claude-sonnet-5-5", ANTHROPIC_API_KEY: "k" })).not.toHaveProperty("profileFormUrl");
  });
});

describe("the specialists' own bots", () => {
  const env = (extra: Record<string, string>) => ({
    TELEGRAM_BOT_TOKEN: "ficticio-principal",
    TELEGRAM_ALLOWED_USER_ID: "111111111",
    LLM_MODEL: "anthropic:modelo-de-prueba",
    ANTHROPIC_API_KEY: "clave-de-prueba",
    ...extra,
  });

  it("are optional, each on its own", () => {
    expect(loadConfig(env({ TELEGRAM_BOT_TOKEN_TRAINER: "ficticio-entrenador", TELEGRAM_BOT_TOKEN_DIETITIAN: "" })).specialistBotTokens).toEqual({
      trainer: "ficticio-entrenador",
      dietitian: null,
    });
  });

  it.each([
    [{ TELEGRAM_BOT_TOKEN_TRAINER: "ficticio-principal" }, "TELEGRAM_BOT_TOKEN_TRAINER"],
    [{ TELEGRAM_BOT_TOKEN_TRAINER: "ficticio-igual", TELEGRAM_BOT_TOKEN_DIETITIAN: "ficticio-igual" }, "TELEGRAM_BOT_TOKEN_DIETITIAN"],
  ])("a repeated token is an error that never shows it", (extra, variable) => {
    let message = "";
    try {
      loadConfig(env(extra as Record<string, string>));
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(variable);
    expect(message).not.toContain("ficticio");
  });
});

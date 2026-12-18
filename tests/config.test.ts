import { describe, expect, it } from "vitest";
import { ConfigError, loadConfig } from "../src/config.ts";

const validEnv = {
  TELEGRAM_BOT_TOKEN: "test-token",
  TELEGRAM_ALLOWED_USER_ID: "111111111",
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
      telegramBotToken: "test-token",
      telegramAllowedUserId: 111111111,
      logLevel: "info",
      timezone: "Europe/Madrid",
      heartbeatPath: "/tmp/ai-fitness-bot.heartbeat",
    });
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
      "LOG_LEVEL",
      "TELEGRAM_ALLOWED_USER_ID",
      "TELEGRAM_BOT_TOKEN",
    ]);
  });

  it("never includes variable values in the error message", () => {
    const secret = "123456:SECRET-VALUE";
    const error = configErrorOf({ TELEGRAM_BOT_TOKEN: secret, TELEGRAM_ALLOWED_USER_ID: secret });
    expect(error.message).not.toContain("SECRET-VALUE");
    expect(error.message).toContain("TELEGRAM_ALLOWED_USER_ID");
  });
});

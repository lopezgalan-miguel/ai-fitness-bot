import { beforeEach, describe, expect, it } from "vitest";
import type { Agent } from "../src/agents/manager/agent.ts";
import { GENERIC_ERROR_REPLY } from "../src/agents/shared/errors.ts";
import type { IncomingMessage } from "../src/channels/channel.ts";
import { createCoachHandler, START_DISCLAIMER } from "../src/coach.ts";
import { createLogger } from "../src/logger.ts";
import { openDatabase } from "../src/storage/db.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

const msg = (text: string): IncomingMessage => ({
  userId: 111111111,
  chatId: 111111111,
  text,
  receivedAt: new Date("2026-01-15T12:00:00Z"),
});

let settings: SettingsRepo;
let lines: string[];
const logger = () => createLogger("debug", (line) => lines.push(line));
const echoAgent: Agent = { runTurn: async (text) => ({ text: `respuesta a ${text}`, speaker: "manager" }) };
const M = "🧭 Manager\n";

beforeEach(() => {
  settings = new SettingsRepo(openDatabase(":memory:"), USER_ID);
  lines = [];
});

describe("createCoachHandler", () => {
  it("passes the text to the agent and returns its reply", async () => {
    const handler = createCoachHandler({ agent: echoAgent, settings, logger: logger() });
    expect(await handler(msg("hola"))).toBe(`${M}respuesta a hola`);
  });

  it("shows the health notice on the first /start only, also after a restart", async () => {
    const first = createCoachHandler({ agent: echoAgent, settings, logger: logger() });
    expect(await first(msg("/start"))).toBe(`${START_DISCLAIMER}\n\n${M}respuesta a /start`);
    const afterRestart = createCoachHandler({ agent: echoAgent, settings, logger: logger() });
    expect(await afterRestart(msg("/start"))).toBe(`${M}respuesta a /start`);
  });

  it("does not treat other commands or text mentioning /start as /start", async () => {
    const handler = createCoachHandler({ agent: echoAgent, settings, logger: logger() });
    expect(await handler(msg("/startx"))).toBe(`${M}respuesta a /startx`);
    expect(await handler(msg("¿qué hace /start?"))).toBe(`${M}respuesta a ¿qué hace /start?`);
    expect(settings.get("disclaimer_shown")).toBeNull();
  });

  it("answers a failed turn with a short notice and logs it without the text", async () => {
    const failing: Agent = {
      runTurn: async () => {
        throw new Error("boom");
      },
    };
    const handler = createCoachHandler({ agent: failing, settings, logger: logger() });
    expect(await handler(msg("texto-privado"))).toBe(GENERIC_ERROR_REPLY);
    expect(lines.map((l) => JSON.parse(l).msg)).toContain("turn_failed");
    expect(lines.join("")).not.toContain("texto-privado");
  });

  it("labels the reply with the specialist that prepared it", async () => {
    const agent: Agent = { runTurn: async () => ({ text: "Dieta lista.", speaker: "dietitian" }) };
    const handler = createCoachHandler({ agent, settings, logger: logger() });
    expect(await handler(msg("dieta"))).toBe("🥗 Dietista\nDieta lista.");
  });

  it("processes two messages in order without overlapping turns", async () => {
    const events: string[] = [];
    const slowAgent: Agent = {
      runTurn: async (text) => {
        events.push(`start ${text}`);
        await new Promise((resolve) => setTimeout(resolve, text === "uno" ? 20 : 1));
        events.push(`end ${text}`);
        return { text, speaker: "manager" };
      },
    };
    const handler = createCoachHandler({ agent: slowAgent, settings, logger: logger() });
    await Promise.all([handler(msg("uno")), handler(msg("dos"))]);
    expect(events).toEqual(["start uno", "end uno", "start dos", "end dos"]);
  });
});

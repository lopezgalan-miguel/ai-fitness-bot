import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Channel } from "../src/channels/channel.ts";
import { WEEKDAYS } from "../src/domain/profile.ts";
import { localIsoDate } from "../src/domain/dates.ts";
import { localTime } from "../src/domain/schedule.ts";
import { runCoach } from "../src/run.ts";
import { openDatabase } from "../src/storage/db.ts";
import { RemindersRepo } from "../src/storage/repos/reminders-repo.ts";
import { UsageRepo } from "../src/storage/repos/usage-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { createCoach, reportCriteria, reportPdfConfig } from "../src/app.ts";
import { loadChatConfig } from "../src/config.ts";
import { DEFAULT_PDF_THEME } from "../src/pdf/config.ts";
import { createLogger } from "../src/logger.ts";
import { TEST_CRITERIA } from "./helpers/criteria.ts";

function logged() {
  const lines: string[] = [];
  return { logger: createLogger("info", (line) => lines.push(line)), entries: () => lines.map((l) => JSON.parse(l)) };
}

describe("reportCriteria", () => {
  it("uses valid criteria without warnings", () => {
    const { logger, entries } = logged();
    expect(reportCriteria({ ok: true, criteria: TEST_CRITERIA }, logger)).toBe(TEST_CRITERIA);
    expect(entries()).toEqual([]);
  });

  it("warns when the training section is missing, but keeps the rest of the criteria", () => {
    const { logger, entries } = logged();
    const { training: _training, ...old } = TEST_CRITERIA;
    expect(reportCriteria({ ok: true, criteria: old }, logger)).toBe(old);
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "criteria_training_missing" })]);
  });

  it("warns when the criteria are unavailable and gives none", () => {
    const { logger, entries } = logged();
    expect(reportCriteria({ ok: false, reason: "missing", detail: "No existe" }, logger)).toBeNull();
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "criteria_unavailable", reason: "missing" })]);
  });
});

describe("reportPdfConfig", () => {
  it("uses the PDF header of config/pdf.json, or the neutral defaults without it", () => {
    const { logger, entries } = logged();
    const theme = { ...DEFAULT_PDF_THEME, brandName: "Estudio Ficticio" };
    expect(reportPdfConfig({ ok: true, source: "file", theme }, logger)).toBe(theme);
    expect(reportPdfConfig({ ok: true, source: "default", theme: DEFAULT_PDF_THEME }, logger)).toBe(DEFAULT_PDF_THEME);
    expect(entries().map((e) => e.level)).toEqual(["info", "info"]);
  });

  it("an invalid config/pdf.json does not stop the bot: neutral defaults and a warning that says what is wrong", () => {
    const { logger, entries } = logged();
    const detail = "config/pdf.json no es válido. colors.primary: Usa un color hexadecimal de 6 cifras, como #334155";
    expect(reportPdfConfig({ ok: false, reason: "invalid", detail }, logger)).toBe(DEFAULT_PDF_THEME);
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "pdf_config_invalid", detail })]);
  });
});

describe("createCoach", () => {
  it("connects the scheduler to the bot's own data: /recordatorios and the first tick see the same check-in", async () => {
    const { logger, entries } = logged();
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath: ":memory:" };
    const coach = createCoach({ config, userId: 111111111, logger, formUrl: null });
    const scheduler = coach.scheduler(async () => {});
    scheduler.start();
    await scheduler.stop();
    expect(entries()).toContainEqual(expect.objectContaining({ msg: "scheduler_started", reminders: 1 }));
    coach.close();
  });

  it("never writes on its own in the middle of a turn, nor the other way round", async () => {
    const dbPath = join(mkdtempSync(join(tmpdir(), "fitness-bot-")), "bot.sqlite");
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath };
    const coach = createCoach({ config, userId: 1, logger: logged().logger, formUrl: null });
    const db = openDatabase(dbPath);
    new SettingsRepo(db, 1).set("profile_keyboard_shown", "x");
    const at = new Date();
    new RemindersRepo(db, 1).save(
      { type: "meal", schedule: { time: localTime(at, config.timezone), days: [...WEEKDAYS] }, text: null, ignoreQuiet: true },
      new Date(at.getTime() - 120_000),
    );
    let arrive = () => {};
    const tick = coach.scheduler(() => new Promise<void>((resolve) => (arrive = resolve))).tick();
    await new Promise((resolve) => setImmediate(resolve));
    let answered = false;
    const turn = coach.handler({ userId: 1, chatId: 1, text: "/hoy", receivedAt: at }).then(() => (answered = true));
    await new Promise((resolve) => setImmediate(resolve));
    expect(answered).toBe(false);
    arrive();
    await Promise.all([tick, turn]);
    expect(answered).toBe(true);
    db.close();
    coach.close();
  });
});

describe("createCoach: limits and copies", () => {
  const setup = (extra: object) => {
    const root = mkdtempSync(join(tmpdir(), "fitness-bot-"));
    const dbPath = join(root, "bot.sqlite");
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath, ...extra };
    const coach = createCoach({ config, userId: 1, logger: logged().logger, formUrl: null });
    const db = openDatabase(dbPath);
    new SettingsRepo(db, 1).set("profile_keyboard_shown", "x");
    return { root, coach, db, today: localIsoDate(new Date(), config.timezone) };
  };

  it("no message nor photo reaches a model once the limit of the day is reached", async () => {
    const { coach, db, today } = setup({ dailyCallLimit: 1 });
    new UsageRepo(db, 1).begin(today, "manager");
    const base = { userId: 1, chatId: 1, receivedAt: new Date() };
    const text = async (msg: object) => ((await coach.handler({ ...base, text: "", ...msg })) as { text: string }).text;
    expect(await text({ text: "hola" })).toMatch(/tope de 1 llamadas/);
    expect(await text({ image: { data: new Uint8Array([1]), mediaType: "image/png" } })).toMatch(/tope de 1 llamadas/);
    expect(await text({ text: "/gasto" })).toMatch(/1 de 1 llamadas/);
    expect(new UsageRepo(db, 1).callsOn(today)).toBe(1);
    db.close();
    coach.close();
  });

  it("the copies start with the bot, and closing waits for them", async () => {
    const backupDir = mkdtempSync(join(tmpdir(), "fitness-copias-"));
    const { coach, db } = setup({ backupDir });
    const scheduler = coach.scheduler(async () => {});
    scheduler.start();
    await scheduler.stop();
    expect(readdirSync(backupDir)).toEqual([expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)]);
    expect(readdirSync(join(backupDir, readdirSync(backupDir)[0]!))).toContain("coach.sqlite");
    db.close();
    coach.close();
  });
});

describe("runCoach", () => {
  it("starts the scheduler with the channel, sends through it and closes everything in order", async () => {
    const events: string[] = [];
    let end = () => {};
    const channel: Channel = {
      start: () => (events.push("channel start"), new Promise<void>((resolve) => (end = resolve))),
      send: async (chatId, { text }) => void events.push(`send ${chatId} ${text}`),
      stop: async () => (events.push("channel stop"), end()),
    };
    const coach = {
      handler: async () => null,
      scheduler: (send: (message: { text: string }) => Promise<void>) => ({
        start: () => (events.push("scheduler start"), void send({ text: "Aviso" })),
        stop: async () => void events.push("scheduler stop"),
        tick: async () => {},
      }),
      close: () => void events.push("close"),
    };
    const running = runCoach({ coach, channel, chatId: 7 });
    await running.stop();
    await running.done;
    expect(events).toEqual(["scheduler start", "send 7 Aviso", "channel start", "scheduler stop", "channel stop", "scheduler stop", "close"]);
  });
});

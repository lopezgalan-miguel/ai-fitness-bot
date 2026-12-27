import { mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Channel, OutgoingMessage } from "../src/channels/channel.ts";
import { InjuriesRepo } from "../src/storage/repos/injuries-repo.ts";
import { GoalsRepo } from "../src/storage/repos/goals-repo.ts";
import { MealsRepo } from "../src/storage/repos/meals-repo.ts";
import { PlansRepo } from "../src/storage/repos/plans-repo.ts";
import { WEEKDAYS } from "../src/domain/profile.ts";
import { localIsoDate } from "../src/domain/dates.ts";
import { localTime } from "../src/domain/schedule.ts";
import { runCoach } from "../src/run.ts";
import { openDatabase } from "../src/storage/db.ts";
import { RemindersRepo } from "../src/storage/repos/reminders-repo.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { UsageRepo } from "../src/storage/repos/usage-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../src/storage/repos/workouts-repo.ts";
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
    expect(entries()).toContainEqual(expect.objectContaining({ msg: "scheduler_started", reminders: 3 }));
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
    const db = openDatabase(config.dbPath);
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

  /** Anthropic's API, answered here: what each agent says depends on the tools it has. */
  const stubApi = (answer: (body: { tools?: { name: string }[]; messages: { content: unknown }[] }) => object[]) => {
    vi.stubEnv("ANTHROPIC_API_KEY", "clave-de-prueba");
    vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
      const content = answer(JSON.parse(init.body));
      const stop_reason = content.some((c) => (c as { type: string }).type === "tool_use") ? "tool_use" : "end_turn";
      const body = { type: "message", id: "m", role: "assistant", model: "x", content, stop_reason, stop_sequence: null, usage: { input_tokens: 100, output_tokens: 10 } };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    });
  };
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
  const say = async (coach: ReturnType<typeof createCoach>, text: string) =>
    (await coach.handler({ userId: 1, chatId: 1, receivedAt: new Date(), text })) as { text: string; documents?: { content: Uint8Array }[] };

  it("the calls of every agent are counted", async () => {
    const asked: string[] = [];
    stubApi(({ tools = [], messages }) => {
      const isManager = tools.some((t) => t.name === "ask_dietitian");
      const next = ["ask_dietitian", "ask_trainer", "ask_physio"].find((name) => !asked.includes(name));
      if (!isManager || next === undefined || messages.length === 0) return [{ type: "text", text: "Listo." }];
      asked.push(next);
      return [{ type: "tool_use", id: `t${asked.length}`, name: next, input: { request: "¿Qué opinas?" } }];
    });
    const root = mkdtempSync(join(tmpdir(), "fitness-bot-"));
    const before = openDatabase(join(root, "bot.sqlite"));
    // A food without its Spanish name: the translator takes it at the start.
    before
      .prepare("INSERT INTO foods_usda (user_id, fdc_id, name, kcal, protein_g, carbs_g, fat_g, fetched_at) VALUES (1, 7, 'Rice', 1, 1, 1, 1, 'x')")
      .run();
    before.close();
    const { coach, db } = setup({ dbPath: join(root, "bot.sqlite") });
    await say(coach, "hola");
    const report = (await say(coach, "/gasto")).text;
    for (const agent of ["Manager: 4", "Dietista: 1", "Entrenador: 1", "Fisioterapeuta: 1", "Traductor: 1"]) expect(report).toContain(agent);
    db.close();
    coach.close();
  });

  it("a message that uses too many tokens is cut; the next one starts from zero", async () => {
    stubApi(({ tools = [], messages }) =>
      tools.some((t) => t.name === "ask_dietitian") && JSON.stringify(messages.at(-1)).includes("mucho")
        ? [{ type: "tool_use", id: "t1", name: "get_profile", input: {} }]
        : [{ type: "text", text: "Hola." }],
    );
    const { coach, db } = setup({ maxTurnTokens: 50 });
    expect((await say(coach, "mucho")).text).toMatch(/más pequeñas/);
    expect((await say(coach, "hola")).text).toContain("Hola.");
    expect((await say(coach, "hola")).text).toContain("Hola.");
    db.close();
    coach.close();
  });

  it("/exportar sends what the bot has stored", async () => {
    const { coach, db } = setup({});
    new ProfileRepo(db, 1).save({ goal: "Ganar fuerza" });
    const { documents } = await say(coach, "/exportar");
    expect(Buffer.from(documents![0]!.content).toString("utf8")).toContain("Ganar fuerza");
    db.close();
    coach.close();
  });

  it("one copy a day, with the author's files of config/", async () => {
    const backupDir = mkdtempSync(join(tmpdir(), "fitness-copias-"));
    const { logger, entries } = logged();
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath: ":memory:", backupDir };
    const coach = createCoach({ config, userId: 1, logger, formUrl: null });
    await coach.scheduler(async () => {}).tick();
    await coach.scheduler(async () => {}).tick();
    expect(entries().filter((e) => String(e.msg).startsWith("backup_")).map((e) => e.msg)).toEqual(["backup_done"]);
    const own = readdirSync(new URL("../config", import.meta.url)).filter((name) => !name.includes(".example.") && !name.startsWith("."));
    expect(readdirSync(join(backupDir, readdirSync(backupDir)[0]!, "config")).sort()).toEqual(own.sort());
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

describe("createCoach: the specialists' chats", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("the trainer's chat logs a workout without the manager, and the other chats know what was said", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "clave-de-prueba");
    const calls: { tools: string[]; system: string }[] = [];
    const script = [
      { type: "tool_use", id: "t1", name: "log_activity", input: { type: "Judo", durationMin: 60, intensity: "moderate" } },
      { type: "text", text: "Sesenta minutos de judo, apuntados." },
      { type: "text", text: "Hola." },
      { type: "text", text: "Buenas." },
    ];
    vi.stubGlobal("fetch", async (_url: unknown, init: { body: string }) => {
      const body = JSON.parse(init.body) as { tools?: { name: string }[]; system: unknown };
      const content = [script[calls.length]!];
      calls.push({ tools: (body.tools ?? []).map((t) => t.name), system: JSON.stringify(body.system) });
      const stop_reason = content[0]!.type === "tool_use" ? "tool_use" : "end_turn";
      return new Response(
        JSON.stringify({ type: "message", id: "m", role: "assistant", model: "x", content, stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } }),
        { headers: { "content-type": "application/json" } },
      );
    });
    const dbPath = join(mkdtempSync(join(tmpdir(), "fitness-bot-")), "bot.sqlite");
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath };
    const coach = createCoach({ config, userId: 1, logger: logged().logger, formUrl: null });
    const db = openDatabase(dbPath);
    new SettingsRepo(db, 1).set("profile_keyboard_shown", "x");
    const msg = (text: string) => ({ userId: 1, chatId: 1, receivedAt: new Date(), text });

    expect(await coach.specialists.trainer(msg("He hecho una hora de judo"))).toMatchObject({ text: expect.stringMatching(/apuntados\.$/) });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.tools).toContain("log_activity");
    expect(calls[0]!.tools).not.toContain("ask_trainer");
    expect(new WorkoutsRepo(db, 1).activities({ fromDate: "2020-01-01" })).toHaveLength(1);

    await coach.specialists.dietitian(msg("hola"));
    await coach.handler(msg("hola"));
    expect(calls[2]!.system).toContain("He hecho una hora de judo");
    expect(calls[3]!.system).toContain("He hecho una hora de judo");
    db.close();
    coach.close();
  });
});

describe("createCoach: what a yes confirms, in each chat", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  type Chat = "manager" | "trainer" | "dietitian";
  type Request = { system: unknown; tools?: { name: string }[]; messages: unknown[] };
  const CHATS: Chat[] = ["manager", "trainer", "dietitian"];
  const say = (text: string) => ({ type: "text", text });
  let calls = 0;
  const use = (name: string, input: object) => ({ type: "tool_use", id: `t${(calls += 1)}`, name, input });
  const present = (id: number) => [use("show_proposal", { kind: "injury", id }), say("¿Las confirmas?")];
  const confirm = (id: number) => [use("confirm_injury_restrictions", { injuryId: id }), say("Hecho.")];

  /** A user with an injury whose restrictions nobody has shown yet, and models that follow a script. */
  function setup() {
    vi.stubEnv("ANTHROPIC_API_KEY", "clave-de-prueba");
    const script: { type: string }[] = [];
    const requests: Request[] = [];
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string | URL, init?: RequestInit) => {
      // The PDF engine loads itself with a data: URL.
      if (String(url).startsWith("data:")) return realFetch(url, init);
      requests.push(JSON.parse(String(init?.body)) as Request);
      const next = script.shift() ?? say("Fin del guion.");
      const stop_reason = next.type === "tool_use" ? "tool_use" : "end_turn";
      const body = { type: "message", id: "m", role: "assistant", model: "x", content: [next], stop_reason, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } };
      return new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } });
    });
    const dbPath = join(mkdtempSync(join(tmpdir(), "fitness-bot-")), "bot.sqlite");
    const config = { ...loadChatConfig({ ANTHROPIC_API_KEY: "clave-de-prueba", LLM_MODEL: "anthropic:modelo-de-prueba" }), dbPath };
    const coach = createCoach({ config, userId: 1, logger: logged().logger, formUrl: null });
    const db = openDatabase(dbPath);
    new SettingsRepo(db, 1).set("profile_keyboard_shown", "x");
    const injuries = new InjuriesRepo(db, 1);
    const id = injuries.record(
      { zone: "Hombro", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: [] } },
      new Date(Date.now() - 3_600_000),
    );
    const send = async (chat: Chat, text: string, steps: { type: string }[], { sentAt = new Date(), arrives = true } = {}) => {
      script.push(...steps);
      const handler = chat === "manager" ? coach.handler : coach.specialists[chat];
      const reply = (await handler({ userId: 1, chatId: 1, receivedAt: sentAt, text })) as OutgoingMessage;
      if (arrives) reply.onDelivered?.();
      return reply;
    };
    return { coach, db, id, send, requests, confirmed: () => injuries.listActive()[0]!.restrictionsConfirmed, close: () => (db.close(), coach.close()) };
  }

  it.each(CHATS)("%s: a yes to what was shown there is enough", async (chat) => {
    const { id, send, confirmed, close } = setup();
    await send(chat, "¿qué tengo pendiente?", present(id));
    await send(chat, "sí", confirm(id));
    expect(confirmed()).toBe(true);
    close();
  });

  it.each(CHATS)("%s: not a yes sent before it arrived, nor to a message that never did", async (chat) => {
    const { id, send, confirmed, close } = setup();
    await send(chat, "¿qué tengo pendiente?", present(id), { arrives: false });
    await send(chat, "sí", confirm(id), { arrives: false });
    expect(confirmed()).toBe(false);
    await send(chat, "¿qué tengo pendiente?", present(id));
    await send(chat, "sí", confirm(id), { sentAt: new Date(Date.now() - 60_000), arrives: false });
    expect(confirmed()).toBe(false);
    close();
  });

  it.each(CHATS)("%s: not a loose yes to what was shown in another chat", async (chat) => {
    const { id, send, confirmed, close } = setup();
    await send(chat === "manager" ? "trainer" : "manager", "¿qué tengo pendiente?", present(id));
    await send(chat, "sí", confirm(id));
    expect(confirmed()).toBe(false);
    // The rejection made the agent ask here.
    await send(chat, "sí", confirm(id));
    expect(confirmed()).toBe(true);
    close();
  });

  it.each(["manager", "dietitian"] as const)("%s: the pending meals of /hoy count as shown there", async (chat) => {
    const { db, send, close } = setup();
    const meals = new MealsRepo(db, 1);
    const meal = meals.savePending(
      { description: "Arroz", eatenAt: new Date(), items: [], totals: { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }, origin: "text", confidence: "high" },
      new Date(Date.now() - 60_000),
    );
    expect((await send(chat, "/hoy", [])).text).toContain("Arroz");
    await send(chat, "sí", [use("confirm_meal", { mealId: meal.id }), say("Apuntada.")]);
    expect(meals.listPending()).toEqual([]);
    close();
  });

  it("a goal, only with a yes to a message that had arrived", async () => {
    const { db, send, close } = setup();
    const goals = new GoalsRepo(db, 1);
    const propose = () =>
      goals.propose({ agent: "manager", phaseIndex: 0, metric: "weight", startValue: 80, targetValue: 76, unit: "kg", deadline: "2027-03-01" }, new Date(Date.now() - 60_000));
    const id = propose();
    const present = () => [use("show_proposal", { kind: "goal", id }), say("76 kg. ¿Lo fijamos?")];
    const yes = () => [use("confirm_goal", { goalId: id }), say("Hecho.")];
    await send("manager", "¿qué objetivo hay?", present(), { arrives: false });
    await send("manager", "sí", yes(), { arrives: false });
    expect(goals.get(id)?.status).toBe("proposed");
    await send("manager", "¿qué objetivo hay?", present());
    await send("manager", "sí", yes(), { sentAt: new Date(Date.now() - 60_000), arrives: false });
    expect(goals.get(id)?.status).toBe("proposed");
    await send("manager", "sí", yes());
    expect(goals.get(id)?.status).toBe("active");
    close();
  });

  it.each([
    ["trainer", "consult_dietitian", "log_meal"],
    ["dietitian", "consult_trainer", "log_workout"],
  ] as const)("the %s answers with what its colleague says, who only reads", async (chat, consult, writes) => {
    const { send, requests, close } = setup();
    const reply = await send(chat, "mañana hago pierna, ¿qué ceno?", [use(consult, { question: "¿Qué cena antes de pierna?" }), say("DATO-DEL-OTRO"), say("Según tu otro especialista: DATO-DEL-OTRO.")]);
    expect(reply.text).toContain("Según tu otro especialista: DATO-DEL-OTRO.");
    expect(requests).toHaveLength(3);
    const tools = requests.map((r) => (r.tools ?? []).map((t) => t.name));
    expect(tools[0]).toContain(consult);
    expect(tools[1]).toContain("get_active_plan");
    for (const name of [writes, "save_plan", "consult_dietitian", "consult_trainer", "ask_physio"]) expect(tools[1]).not.toContain(name);
    expect(JSON.stringify(requests[1]?.system)).toContain("Te consulta otro especialista");
    expect(JSON.stringify(requests[2]?.messages)).toContain("DATO-DEL-OTRO");
    close();
  });

  it("a routine is activated in the trainer's chat, with its PDF", async () => {
    const { db, send, close } = setup();
    const plans = new PlansRepo(db, 1);
    const plan = { days: [{ name: "Pierna", weekday: "mon", exercises: [{ exercise: "Sentadilla", sets: 3, repMin: 5, repMax: 8 }] }], progression: "Doble progresión." };
    const { id } = plans.saveDraft("training", { plan, phase: "Fuerza", generic: false, weeklySets: { quads: 3 }, lowVolume: [] }, "Rutina", new Date(Date.now() - 60_000));
    await send("trainer", "¿qué tengo pendiente?", [use("show_proposal", { kind: "plan", id }), say("¿La activo?")]);
    const reply = await send("trainer", "sí", [use("activate_plan", { planId: id }), say("Activa.")]);
    expect(plans.getActive("training")?.id).toBe(id);
    expect(reply.documents).toHaveLength(1);
    close();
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

  const quiet = {
    handler: async () => null,
    scheduler: () => ({ start: () => {}, stop: async () => {}, tick: async () => {} }),
  };
  const lasting = (name: string, events: string[]): Channel => {
    let end = () => {};
    return {
      start: () => (events.push(`${name} start`), new Promise<void>((resolve) => (end = resolve))),
      send: async () => {},
      stop: async () => (events.push(`${name} stop`), end()),
    };
  };

  it("a specialist's bot that does not start is logged and stops nobody else", async () => {
    const events: string[] = [];
    const { logger, entries } = logged();
    const broken: Channel = { start: async () => Promise.reject(new Error("401")), send: async () => {}, stop: async () => {} };
    const coach = { ...quiet, specialists: { trainer: async () => null, dietitian: async () => null }, close: () => void events.push("close") };
    const running = runCoach({ coach, channel: lasting("main", events), chatId: 7, specialists: { trainer: broken, dietitian: lasting("dietitian", events) }, logger });
    await new Promise((resolve) => setImmediate(resolve));
    expect(events).toEqual(["dietitian start", "main start"]);
    expect(entries()).toEqual([expect.objectContaining({ msg: "specialist_bot_failed", chat: "trainer" })]);
    await running.stop();
    await running.done;
    expect(events.at(-1)).toBe("close");
  });

  it("if the main one fails, the specialists stop before the database closes", async () => {
    const events: string[] = [];
    const main: Channel = { start: async () => Promise.reject(new Error("caído")), send: async () => {}, stop: async () => {} };
    const coach = { ...quiet, specialists: { trainer: async () => null, dietitian: async () => null }, close: () => void events.push("close") };
    await expect(runCoach({ coach, channel: main, chatId: 7, specialists: { trainer: lasting("trainer", events) } }).done).rejects.toThrow("caído");
    expect(events).toEqual(["trainer start", "trainer stop", "close"]);
  });
});

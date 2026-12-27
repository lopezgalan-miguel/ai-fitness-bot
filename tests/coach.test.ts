import { SpendLimitError } from "../src/agents/shared/spend.ts";
import { beforeEach, describe, expect, it } from "vitest";
import type { Agent } from "../src/agents/manager/agent.ts";
import { GENERIC_ERROR_REPLY } from "../src/agents/shared/errors.ts";
import type { IncomingMessage } from "../src/channels/channel.ts";
import { createCoachHandler, FILE_BUTTON, FORM_BUTTON, FORM_RECEIVED, START_DISCLAIMER } from "../src/coach.ts";
import { renderProfileTemplate } from "../src/domain/profile-form.ts";
import type { Profile } from "../src/domain/profile.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { createLogger } from "../src/logger.ts";
import { openDatabase } from "../src/storage/db.ts";
import { BODY_PAUSE_SETTING } from "../src/progress/record.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { MessageRepo } from "../src/storage/repos/message-repo.ts";
import type { DayMarksRepo } from "../src/storage/repos/day-marks-repo.ts";
import { PlansRepo } from "../src/storage/repos/plans-repo.ts";
import { WorkoutsRepo } from "../src/storage/repos/workouts-repo.ts";
import type { RoutinePlan } from "../src/domain/training.ts";
import type { PdfService } from "../src/pdf/service.ts";
import { DocumentsRepo } from "../src/storage/repos/documents-repo.ts";
import { FoodsRepo } from "../src/storage/repos/foods-repo.ts";
import { idlePhotoChannel, pdfService, proactiveStores } from "./helpers/team.ts";
import { compact, pdfText } from "./helpers/pdf-text.ts";
import { dietStoredPlan, FOODS_SEED, routineStoredPlan } from "./pdf/fixtures.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

const msg = (text: string): IncomingMessage => ({
  userId: 111111111,
  chatId: 111111111,
  text,
  receivedAt: new Date("2026-01-15T12:00:00Z"),
});

let settings: SettingsRepo;
let training: { marks: DayMarksRepo; messages: MessageRepo; plans: PlansRepo; workouts: WorkoutsRepo; pdfs: PdfService; timezone: string; now: () => Date } & ReturnType<
  typeof idlePhotoChannel
> & Pick<ReturnType<typeof proactiveStores>, "checkins" | "reminders" | "spend" | "exportData" | "emailer" | "measurements">;
let documents: DocumentsRepo;
let db: ReturnType<typeof openDatabase>;
let profiles: ProfileRepo;
const FORM_URL = "https://example.org/perfil.html";

/** Fictitious, complete profile. */
const complete: Profile = {
  goal: "Ganar fuerza",
  sex: "F",
  birthDate: "1992-04-10",
  heightCm: 168,
  weightKg: 61,
  activityLevel: "moderate",
  experience: "beginner",
  trainingDays: ["mon", "thu"],
  equipment: ["mancuernas"],
  foodPreferences: ["legumbres"],
  foodExclusions: [],
  weeklyFoodBudgetEur: 60,
  hasDietedBefore: false,
};
let lines: string[];
const logger = () => createLogger("debug", (line) => lines.push(line));
const echoAgent: Agent = { runTurn: async (text) => ({ text: `respuesta a ${text}`, speaker: "manager" }) };
const M = "🧭 Manager\n";
/** An installation already in use: the health notice went out with an earlier message. */
const noticeAlreadyShown = () => settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");

beforeEach(() => {
  db = openDatabase(":memory:");
  documents = new DocumentsRepo(db, USER_ID);
  settings = new SettingsRepo(db, USER_ID);
  profiles = new ProfileRepo(db, USER_ID);
  profiles.save(complete);
  lines = [];
  // Thursday 15 January 2026, midday in Madrid.
  training = {
    ...idlePhotoChannel(db, USER_ID),
    ...proactiveStores(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    pdfs: pdfService(db, USER_ID, { now: () => new Date("2026-01-15T12:00:00Z") }),
    timezone: "Europe/Madrid",
    now: () => new Date("2026-01-15T12:00:00Z"),
  };
});

describe("createCoachHandler", () => {
  it("passes the text to the agent and returns its reply", async () => {
    noticeAlreadyShown();
    const handler = createCoachHandler({ ...training, agent: echoAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await handler(msg("hola"))).toEqual({ text: `${M}respuesta a hola` });
  });

  it("shows the health notice on the first /start only, also after a restart", async () => {
    const first = createCoachHandler({ ...training, agent: echoAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await first(msg("/start"))).toEqual({ text: `${START_DISCLAIMER}\n\n${M}respuesta a /start` });
    const afterRestart = createCoachHandler({ ...training, agent: echoAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await afterRestart(msg("/start"))).toEqual({ text: `${M}respuesta a /start` });
  });

  it("shows the health notice on the first message of any kind, not only on /start", async () => {
    const handler = createCoachHandler({ ...training, agent: echoAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await handler(msg("hola"))).toEqual({ text: `${START_DISCLAIMER}\n\n${M}respuesta a hola` });
    expect(await handler(msg("/startx"))).toEqual({ text: `${M}respuesta a /startx` });
    expect(await handler(msg("/start"))).toEqual({ text: `${M}respuesta a /start` });
  });

  it("answers a failed turn with a short notice and logs it without the text", async () => {
    noticeAlreadyShown();
    const failing: Agent = {
      runTurn: async () => {
        throw new Error("boom");
      },
    };
    const handler = createCoachHandler({ ...training, agent: failing, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await handler(msg("texto-privado"))).toEqual({ text: GENERIC_ERROR_REPLY });
    expect(lines.map((l) => JSON.parse(l).msg)).toContain("turn_failed");
    expect(lines.join("")).not.toContain("texto-privado");
  });

  it("labels the reply with the specialist that prepared it", async () => {
    noticeAlreadyShown();
    const agent: Agent = { runTurn: async () => ({ text: "Dieta lista.", speaker: "dietitian" }) };
    const handler = createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await handler(msg("dieta"))).toEqual({ text: "🥗 Dietista\nDieta lista." });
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
    const handler = createCoachHandler({ ...training, agent: slowAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    await Promise.all([handler(msg("uno")), handler(msg("dos"))]);
    expect(events).toEqual(["start uno", "end uno", "start dos", "end dos"]);
  });
});

describe("profile form", () => {
  const turns: string[] = [];
  const spyAgent: Agent = { runTurn: async (text) => (turns.push(text), { text: "Resumen y fases.", speaker: "manager" }) };
  const handlerWith = (formUrl: string | null = FORM_URL) =>
    createCoachHandler({ ...training, agent: spyAgent, settings, profiles, formUrl, logger: logger() });
  beforeEach(() => {
    turns.length = 0;
    profiles.save({});
  });

  it("answers /start without a complete profile by code: notice, explanation and the two buttons, no model", async () => {
    const reply = await handlerWith()(msg("/start"));
    expect(turns).toEqual([]);
    expect(reply).toEqual({
      text: expect.stringMatching(new RegExp(`^${START_DISCLAIMER.slice(0, 20)}.*${FORM_BUTTON}.*${FILE_BUTTON}`, "s")),
      keyboard: { buttons: [{ text: FORM_BUTTON, webAppUrl: FORM_URL }, { text: FILE_BUTTON }] },
    });
  });

  it("answers the first message of any kind with the form, without the model", async () => {
    const reply = await handlerWith()(msg("hola, quiero ponerme en forma"));
    expect(turns).toEqual([]);
    expect(reply).toEqual({
      text: expect.stringMatching(new RegExp(`^${START_DISCLAIMER.slice(0, 20)}.*${FORM_BUTTON}`, "s")),
      keyboard: { buttons: [{ text: FORM_BUTTON, webAppUrl: FORM_URL }, { text: FILE_BUTTON }] },
    });
  });

  it("once the buttons are on screen, the next messages go to the manager", async () => {
    await handlerWith()(msg("hola"));
    await handlerWith()(msg("¿cuánta proteína tiene el pollo?"));
    expect(turns).toEqual(["¿cuánta proteína tiene el pollo?"]);
  });

  it("offers only the file when there is no form page", async () => {
    const reply = await handlerWith(null)(msg("/start"));
    expect(reply).toMatchObject({ keyboard: { buttons: [{ text: expect.stringMatching(/Recibir el formulario/) }] } });
  });

  it("sends /start to the manager once the profile is complete", async () => {
    profiles.save(complete);
    await handlerWith()(msg("/start"));
    expect(turns).toEqual(["/start"]);
  });

  it("the file button sends the template, filled with what is already known, without the model", async () => {
    profiles.save({ heightCm: 170 });
    const reply = await handlerWith()(msg(FILE_BUTTON));
    expect(turns).toEqual([]);
    expect(reply).toMatchObject({ documents: [{ name: "perfil.txt", content: renderProfileTemplate({ heightCm: 170 }) }] });
  });

  it("saves the form, lets the manager take one turn and removes the buttons once the profile is complete", async () => {
    const reply = await handlerWith()({ ...msg(""), attachment: { kind: "form", data: JSON.stringify(complete) } });
    expect(profiles.get()).toEqual(complete);
    expect(turns).toEqual([FORM_RECEIVED]);
    expect(reply).toEqual({ text: "🧭 Manager\nResumen y fases.", keyboard: "remove" });
  });

  it("passes the injuries of the form to the manager, to send them to the physio, without storing them in the profile", async () => {
    await handlerWith()({ ...msg(""), attachment: { kind: "form", data: JSON.stringify({ ...complete, injuries: "tendinitis en el hombro" }) } });
    expect(profiles.get()).toEqual(complete);
    expect(turns).toEqual([`${FORM_RECEIVED}\n[Lesiones o molestias que cuento en el formulario: tendinitis en el hombro]`]);
  });

  it("a form with only injuries still reaches the manager", async () => {
    profiles.save(complete);
    await handlerWith()({ ...msg(""), attachment: { kind: "form", data: JSON.stringify({ injuries: "esguince de tobillo" }) } });
    expect(turns).toEqual([`${FORM_RECEIVED}\n[Lesiones o molestias que cuento en el formulario: esguince de tobillo]`]);
  });

  it("keeps the valid fields, shows the wrong ones first and keeps the buttons while data is missing", async () => {
    const reply = await handlerWith()({ ...msg(""), attachment: { kind: "form", data: JSON.stringify({ heightCm: 170, weightKg: 9999 }) } });
    expect(profiles.get()).toEqual({ heightCm: 170 });
    expect(reply).toEqual({ text: expect.stringMatching(/^No he podido leer:\n- Peso: .*\n\n🧭 Manager\nResumen y fases\.$/s) });
  });

  it("says the form was saved even when the manager's turn fails afterwards", async () => {
    const failing: Agent = { runTurn: async () => Promise.reject(new Error("API caída")) };
    const handler = createCoachHandler({ ...training, agent: failing, settings, profiles, formUrl: FORM_URL, logger: logger() });
    const reply = await handler({ ...msg(""), attachment: { kind: "form", data: JSON.stringify(complete) } });
    expect(profiles.get()).toEqual(complete);
    expect(reply).toEqual({ text: expect.stringMatching(/^He guardado tu perfil\. .*no hace falta que lo reenvíes/s), keyboard: "remove" });
  });

  it("sends the .txt when the form button arrives as text, from a client without Mini Apps", async () => {
    const reply = await handlerWith()(msg(FORM_BUTTON));
    expect(turns).toEqual([]);
    expect(reply).toMatchObject({ documents: [{ name: "perfil.txt" }] });
  });

  it("does not overwrite what the user left untouched in the .txt sent back", async () => {
    profiles.save({ goal: "Ganar fuerza\ncon calma", heightCm: 170 });
    const sentBack = renderProfileTemplate(profiles.get()).replace("Altura: 170", "Altura: 171");
    await handlerWith()({ ...msg(""), attachment: { kind: "file", name: "perfil.txt", content: sentBack } });
    expect(profiles.get()).toEqual({ goal: "Ganar fuerza\ncon calma", heightCm: 171 });
  });

  it("does not wake the model when nothing in the form is valid", async () => {
    const reply = await handlerWith()({ ...msg(""), attachment: { kind: "form", data: "{" } });
    expect(turns).toEqual([]);
    expect(reply).toEqual({ text: expect.stringMatching(/no se ha podido leer/) });
  });

  it("reads the template attached as a file or pasted as a message", async () => {
    const filled = renderProfileTemplate({ heightCm: 171 });
    await handlerWith()({ ...msg(""), attachment: { kind: "file", name: "perfil.txt", content: filled } });
    expect(profiles.get()).toEqual({ heightCm: 171 });
    await handlerWith()(msg(renderProfileTemplate({ heightCm: 172 })));
    expect(profiles.get()).toEqual({ heightCm: 172 });
    expect(turns).toEqual([FORM_RECEIVED, FORM_RECEIVED]);
  });

  it("answers a file that is not the form without the model", async () => {
    const reply = await handlerWith()({ ...msg(""), attachment: { kind: "file", name: "notas.txt", content: "lista de la compra" } });
    expect(turns).toEqual([]);
    expect(reply).toEqual({ text: expect.stringMatching(/no es el formulario/) });
  });

  it("never logs what the form contains", async () => {
    await handlerWith()({ ...msg(""), attachment: { kind: "form", data: JSON.stringify({ ...complete, goal: "texto-privado" }) } });
    expect(lines.join("")).not.toContain("texto-privado");
    expect(lines.map((l) => JSON.parse(l).msg)).toContain("profile_form_received");
  });

  it("removes the buttons after a normal turn that completed the profile", async () => {
    await handlerWith()(msg("/start"));
    const agent: Agent = { runTurn: async () => (profiles.save(complete), { text: "Perfil completo.", speaker: "manager" }) };
    const reply = await createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() })(msg("mido 168"));
    expect(reply).toEqual({ text: "🧭 Manager\nPerfil completo.", keyboard: "remove" });
  });
});


describe("/entreno", () => {
  const turns: string[] = [];
  const spyAgent: Agent = { runTurn: async (text) => (turns.push(text), { text: "respuesta", speaker: "manager" }) };
  const handler = () => createCoachHandler({ ...training, agent: spyAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
  /** A fictitious routine: legs on Thursday. */
  const routine: RoutinePlan = {
    days: [
      { name: "Torso", weekday: "mon", exercises: [{ exercise: "Press banca", sets: 4, repMin: 6, repMax: 8 }] },
      { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8, rir: 2 }] },
    ],
    progression: "Doble progresión.",
  };
  const activate = () =>
    training.plans.activate(
      training.plans.saveDraft("training", { plan: routine, phase: "Fuerza", generic: false, weeklySets: {}, lowVolume: [] }, "x").id,
    );

  beforeEach(() => {
    turns.length = 0;
    noticeAlreadyShown();
  });

  it("answers by code, without the model, with today's session and the trainer's label", async () => {
    activate();
    const reply = await handler()(msg("/entreno"));
    expect(turns).toEqual([]);
    expect(reply).toEqual({ text: expect.stringMatching(/^🏋️ Entrenador\nHoy, jueves, toca Pierna:\n- Sentadilla: 4 × 5–8 repeticiones, RIR 2/) });
  });

  it("also answers /entreno@bot", async () => {
    activate();
    expect(await handler()(msg("/entreno@MiBot"))).toEqual({ text: expect.stringContaining("toca Pierna") });
    expect(turns).toEqual([]);
  });

  it("stores the command and the answer in the history, so the manager sees them", async () => {
    activate();
    await handler()(msg("/entreno"));
    const stored = training.messages.unsummarized();
    expect(stored.map((m) => m.message)).toEqual([
      { role: "user", content: "/entreno" },
      { role: "assistant", content: expect.stringMatching(/^Hoy, jueves, toca Pierna/) },
    ]);
  });

  it("says there is no active routine and suggests asking for one", async () => {
    expect(await handler()(msg("/entreno"))).toEqual({ text: expect.stringMatching(/^🏋️ Entrenador\nTodavía no tienes una rutina activa/) });
    expect(turns).toEqual([]);
  });

  it("says when today is a rest day", async () => {
    activate();
    training.now = () => new Date("2026-01-16T12:00:00Z");
    expect(await handler()(msg("/entreno"))).toEqual({ text: expect.stringContaining("Hoy, viernes, es día de descanso") });
  });

  it("leaves other commands and texts to the manager", async () => {
    await handler()(msg("/entrenos"));
    await handler()(msg("quiero entreno"));
    expect(turns).toEqual(["/entrenos", "quiero entreno"]);
  });

  it("keeps the profile form first while the profile is incomplete", async () => {
    profiles.save({});
    const reply = await handler()(msg("/entreno"));
    expect(reply).toMatchObject({ text: expect.stringContaining(FORM_BUTTON), keyboard: expect.anything() });
  });
});

describe("PDF of an activated plan", () => {
  /** Saves and activates a fictitious plan, as activate_plan does, and returns its id. */
  const activate = (stored: ReturnType<typeof dietStoredPlan>) => {
    const { id } = training.plans.saveDraft(stored.type, stored.content, stored.reason);
    training.plans.activate(id);
    return id;
  };
  const activatingAgent = (ids: () => number[]): Agent => ({
    runTurn: async () => ({ text: "Dieta activada.", speaker: "manager", activatedPlanIds: ids() }),
  });

  beforeEach(() => {
    noticeAlreadyShown();
    new FoodsRepo(db, USER_ID).upsertSeed(FOODS_SEED);
  });

  it("ends the turn that activated a plan by sending its PDF with the reply, and records it", async () => {
    const id = activate(dietStoredPlan());
    const handler = createCoachHandler({ ...training, agent: activatingAgent(() => [id]), settings, profiles, formUrl: FORM_URL, logger: logger() });
    const reply = await handler(msg("Sí, actívala"));
    expect(reply).toEqual({ text: `${M}Dieta activada.`, documents: [{ name: "dieta-v1.pdf", content: expect.any(Uint8Array) }] });
    const pdf = (reply as { documents: { content: Uint8Array }[] }).documents[0]!.content;
    expect(compact(pdfText(pdf))).toContain(compact("Pechuga de pollo"));
    expect(documents.list()).toEqual([expect.objectContaining({ type: "diet", planId: id, planVersion: 1, trigger: "activation" })]);
  });

  it("sends nothing more when the turn activated nothing", async () => {
    const handler = createCoachHandler({ ...training, agent: echoAgent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    expect(await handler(msg("hola"))).toEqual({ text: `${M}respuesta a hola` });
    expect(documents.list()).toEqual([]);
  });

  it("if the PDF fails, the plan stays active, the user gets the reply and is told to use /pdf later, and it is logged", async () => {
    const id = activate(dietStoredPlan());
    const failing: PdfService = { ...training.pdfs, forPlan: async () => Promise.reject(new Error("render roto")) };
    const handler = createCoachHandler({ ...training, pdfs: failing, agent: activatingAgent(() => [id]), settings, profiles, formUrl: FORM_URL, logger: logger() });
    const reply = await handler(msg("Sí, actívala"));
    expect(reply).toEqual({ text: expect.stringMatching(/^🧭 Manager\nDieta activada\.\n\nNo he podido preparar el PDF.*\/pdf/s) });
    expect(training.plans.getActive("diet")?.id).toBe(id);
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ msg: "pdf_failed", trigger: "activation", detail: "render roto" }));
  });
});

describe("/pdf", () => {
  const turns: string[] = [];
  const spyAgent: Agent = { runTurn: async (text) => (turns.push(text), { text: "respuesta", speaker: "manager" }) };
  const handler = (extra: Partial<Parameters<typeof createCoachHandler>[0]> = {}) =>
    createCoachHandler({ ...training, agent: spyAgent, settings, profiles, formUrl: FORM_URL, logger: logger(), ...extra });
  const activate = (stored: ReturnType<typeof dietStoredPlan>) => {
    const { id } = training.plans.saveDraft(stored.type, stored.content, stored.reason);
    training.plans.activate(id);
    return id;
  };

  beforeEach(() => {
    turns.length = 0;
    noticeAlreadyShown();
    new FoodsRepo(db, USER_ID).upsertSeed(FOODS_SEED);
  });

  it("without active plans says so, by code and without the model", async () => {
    const reply = await handler()(msg("/pdf"));
    expect(reply).toEqual({ text: expect.stringMatching(/^🧭 Manager\nTodavía no tienes una dieta ni una rutina activas/) });
    expect(turns).toEqual([]);
    expect(documents.list()).toEqual([]);
  });

  it("sends the PDFs of the active diet and the active routine, without the model, and records them", async () => {
    activate(dietStoredPlan());
    activate(routineStoredPlan());
    const reply = await handler()(msg("/pdf@MiBot"));
    expect(turns).toEqual([]);
    expect(reply).toEqual({
      text: `${M}Aquí tienes los PDF de tu dieta (versión 1) y de tu rutina (versión 1).`,
      documents: [
        { name: "dieta-v1.pdf", content: expect.any(Uint8Array) },
        { name: "rutina-v1.pdf", content: expect.any(Uint8Array) },
      ],
    });
    expect(documents.list().map((d) => [d.type, d.trigger])).toEqual([
      ["training", "command"],
      ["diet", "command"],
    ]);
    // In the history, so the manager knows what the user was sent.
    expect(training.messages.unsummarized().map((m) => m.message)).toEqual([
      { role: "user", content: "/pdf" },
      { role: "assistant", content: "Aquí tienes los PDF de tu dieta (versión 1) y de tu rutina (versión 1)." },
    ]);
  });

  it("sends only the plan that exists", async () => {
    activate(routineStoredPlan());
    expect(await handler()(msg("/pdf"))).toEqual({
      text: `${M}Aquí tienes el PDF de tu rutina (versión 1).`,
      documents: [{ name: "rutina-v1.pdf", content: expect.any(Uint8Array) }],
    });
  });

  it("sends the PDFs it could prepare and says which one failed", async () => {
    activate(dietStoredPlan());
    const routineId = activate(routineStoredPlan());
    const pdfs: PdfService = {
      ...training.pdfs,
      forPlan: async (id, trigger) => (id === routineId ? Promise.reject(new Error("x")) : training.pdfs.forPlan(id, trigger)),
    };
    const reply = await handler({ pdfs })(msg("/pdf"));
    expect(reply).toEqual({
      text: `${M}Aquí tienes el PDF de tu dieta (versión 1).\n\nNo he podido preparar el PDF de tu rutina; inténtalo de nuevo en un rato.`,
      documents: [{ name: "dieta-v1.pdf", content: expect.any(Uint8Array) }],
    });
  });

  it("leaves other commands to the manager and keeps the profile form first", async () => {
    await handler()(msg("/pdfs"));
    expect(turns).toEqual(["/pdfs"]);
    profiles.save({});
    expect(await handler()(msg("/pdf"))).toMatchObject({ text: expect.stringContaining(FORM_BUTTON) });
  });
});

describe("commands of the bot's own messages", () => {
  const setup = () => {
    noticeAlreadyShown();
    const agent: Agent = { runTurn: async () => { throw new Error("sin modelo"); } };
    return createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
  };

  it("/checkin opens it by hand, without the model, and leaves it in the history", async () => {
    const handler = setup();
    expect(await textOf(handler(msg("/checkin")))).toMatch(/^🧭 Manager\nToca el check-in semanal/);
    expect(training.checkins.current()).toMatchObject({ date: "2026-01-15", status: "asked" });
    expect(training.messages.unsummarized().map((m) => m.role)).toEqual(["user", "assistant"]);
  });

  it("/checkin waits for the profile", async () => {
    settings.set("profile_keyboard_shown", "2026-01-01T00:00:00.000Z");
    profiles.save({ goal: "Ganar fuerza" });
    expect(await textOf(setup()(msg("/checkin")))).toMatch(/perfil/);
    expect(training.checkins.current()).toBeNull();
  });

  it("/recordatorios lists them and /pausa stops and restarts them all", async () => {
    const handler = setup();
    training.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false });
    training.reminders.save({ type: "workout", schedule: { time: "07:30", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }, text: null, ignoreQuiet: true });
    const list = await textOf(handler(msg("/recordatorios")));
    expect(list).toContain("- Entreno: los días de entreno a las 07:30.");
    expect(list).toContain("- Check-in semanal: los domingos a las 09:00.");
    expect(list).toContain("Silencio de 22:00 a 08:00");
    expect(await textOf(handler(msg("/pausa")))).toMatch(/en pausa/);
    expect(await textOf(handler(msg("/recordatorios")))).toMatch(/en pausa/);
    expect(await textOf(handler(msg("/pausa")))).toMatch(/activos/);
    expect(settings.get("proactive_paused")).toBeNull();
  });
});

describe("/exportar and /gasto", () => {
  it("answer by code: a JSON file, and the calls of the day", async () => {
    noticeAlreadyShown();
    const agent: Agent = { runTurn: async () => { throw new Error("sin modelo"); } };
    const handler = createCoachHandler({
      ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger(),
      spend: { beginTurn: () => {}, report: () => "Hoy: 4 de 200 llamadas." }, exportData: () => '{"tables":{}}', emailer: null,
    });
    const reply = (await handler(msg("/exportar"))) as { text: string; documents: { name: string; content: Uint8Array }[] };
    expect(reply.documents[0]?.name).toBe("datos-2026-01-15.json");
    expect(Buffer.from(reply.documents[0]!.content).toString("utf8")).toBe('{"tables":{}}');
    expect(((await handler(msg("/gasto"))) as { text: string }).text).toContain("4 de 200 llamadas");
  });

  it("a form saved when the limit is reached: the user knows both things, and its injuries wait in the history", async () => {
    for (const error of [new SpendLimitError("daily", 200), new Error("API caída")]) {
      const agent: Agent = { runTurn: async () => { throw error; } };
      noticeAlreadyShown();
      const handler = createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
      const data = JSON.stringify({ goal: "Ganar fuerza", injuries: "Hernia discal" });
      const reply = (await handler({ ...msg(""), attachment: { kind: "form", data } })) as { text: string };
      expect(reply.text).toMatch(error instanceof SpendLimitError ? /He guardado tu perfil[\s\S]*200 llamadas/ : /He guardado tu perfil/);
      expect(reply.text).toMatch(/lesiones[\s\S]*fisioterapeuta/);
      const stored = training.messages.unsummarized().slice(-2);
      expect(stored.map((m) => m.role)).toEqual(["user", "assistant"]);
      expect(JSON.stringify(stored)).toContain("Hernia discal");
    }
  });

  it("a turn cut after activating a plan says so and sends its PDF", async () => {
    noticeAlreadyShown();
    const { id } = training.plans.saveDraft("diet", { plan: {}, phase: "F" }, "Dieta", new Date());
    const agent: Agent = { runTurn: async () => { training.plans.activate(id, new Date()); throw new SpendLimitError("daily", 200); } };
    const pdfs = { ...training.pdfs, forPlan: async (planId: number) => ({ name: `plan-${planId}.pdf`, content: new Uint8Array([1]) }) } as never;
    const handler = createCoachHandler({ ...training, pdfs, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
    const reply = (await handler(msg("sí, actívala"))) as { text: string; documents: { name: string }[] };
    expect(reply.text).toMatch(/200 llamadas[\s\S]*sí está activ/);
    expect(reply.documents.map((d) => d.name)).toEqual([`plan-${id}.pdf`]);
  });
});

const textOf = async (reply: ReturnType<ReturnType<typeof createCoachHandler>>) => ((await reply) as { text: string }).text;

describe("/meta", () => {
  const seen: string[] = [];
  const agent: Agent = { runTurn: async (text) => (seen.push(text), { text: "Vamos a verlo.", speaker: "manager" }) };
  const handler = () => createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
  beforeEach(() => {
    seen.length = 0;
    noticeAlreadyShown();
  });

  it("shows the goal, its phase and its weight, and asks for the new one, without the model", async () => {
    training.goalPhases.save({ finalGoal: "Ganar músculo", phases: [{ name: "Definición", focus: "f", energy: "deficit" }, { name: "Volumen", focus: "f", energy: "surplus" }] });
    training.goals.activate(training.goals.propose({ agent: "manager", phaseIndex: 0, metric: "weight", startValue: 61, targetValue: 58.5, unit: "kg", deadline: "2026-04-01" }));
    for (const command of ["/meta", "/goal"]) {
      const text = await textOf(handler()(msg(command)));
      expect(text).toContain("Tu meta: Ganar músculo");
      expect(text).toContain("Fase 1 de 2: Definición (déficit)");
      expect(text).toContain("58,5 kg antes del 1 de abril de 2026");
      expect(text).toMatch(/\?/);
    }
    expect(seen).toEqual([]);
    // In the history: the manager knows what the next message answers.
    expect(training.messages.unsummarized()).toHaveLength(4);
  });

  it("shows no weight while the tracking is paused for health", async () => {
    training.goalPhases.save({ finalGoal: "Encontrarme bien", phases: [{ name: "Base", focus: "f", energy: "maintenance" }] });
    training.goals.activate(training.goals.propose({ agent: "manager", phaseIndex: 0, metric: "weight", startValue: 61, targetValue: 58.5, unit: "kg", deadline: "2026-04-01" }));
    settings.set("body_report_paused", "1");
    expect(await textOf(handler()(msg("/meta")))).not.toContain("kg");
  });

  it("without phases agreed, shows what the profile says", async () => {
    expect(await textOf(handler()(msg("/meta")))).toContain("Tu meta: Ganar fuerza");
  });

  it("with the new goal, the manager takes it from there", async () => {
    await handler()(msg("/meta perder peso"));
    await handler()(msg("/goal@mi_bot correr 10 km"));
    expect(seen).toEqual(["Quiero cambiar mi meta: perder peso", "Quiero cambiar mi meta: correr 10 km"]);
  });

  it("waits for the profile", async () => {
    settings.set("profile_keyboard_shown", "2026-01-01T00:00:00.000Z");
    profiles.save({ goal: "Ganar fuerza" });
    expect(await textOf(handler()(msg("/meta perder peso")))).toMatch(/perfil/);
    expect(seen).toEqual([]);
  });
});

describe("commands in English", () => {
  const seen: string[] = [];
  const agent: Agent = { runTurn: async (text) => (seen.push(text), { text: "Modelo.", speaker: "manager" }) };
  const handler = () => createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
  beforeEach(() => {
    seen.length = 0;
    noticeAlreadyShown();
  });

  it.each([
    ["/hoy", "/today"],
    ["/entreno", "/workout"],
    ["/informe", "/report"],
    ["/cuerpo", "/body"],
    ["/recordatorios", "/reminders"],
    ["/exportar", "/export"],
    ["/gasto", "/usage"],
  ])("%s also answers to %s, without the model", async (spanish, english) => {
    const expected = await textOf(handler()(msg(spanish)));
    expect(await textOf(handler()(msg(english)))).toBe(expected);
    expect(await textOf(handler()(msg(`${english}@mi_bot`)))).toBe(expected);
    expect(seen).toEqual([]);
  });

  it("/pause pauses and resumes like /pausa", async () => {
    expect(await textOf(handler()(msg("/pause")))).toContain("quedan en pausa");
    expect(await textOf(handler()(msg("/pausa")))).toContain("vuelven a estar activos");
    expect(seen).toEqual([]);
  });

  it("a longer word is not the command", async () => {
    await handler()(msg("/reports"));
    expect(seen).toEqual(["/reports"]);
  });
});

describe("/informe", () => {
  const handlerWith = (agent: Agent) => createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });
  const eat = () =>
    training.meals.confirm(
      training.meals.savePending({ type: "lunch", description: "Arroz", eatenAt: new Date("2026-01-14T13:00:00Z"), items: [], totals: { kcal: 700, proteinG: 30, carbsG: 90, fatG: 20 }, origin: "text", confidence: "high" }).id,
    );

  it("sends the month so far by code and leaves it in the history", async () => {
    noticeAlreadyShown();
    eat();
    const reply = (await handlerWith({ runTurn: async () => { throw new Error("no model"); } })(msg("/informe"))) as { text: string; documents: { name: string }[] };
    expect(reply.documents.map((d) => d.name)).toEqual(["informe-comidas-2026-01-01-2026-01-15.pdf"]);
    expect(reply.text).toContain("700 kcal");
    expect(training.messages.unsummarized()).toHaveLength(2);
  });

  it("goes with the reply of a turn that asks for some dates", async () => {
    noticeAlreadyShown();
    eat();
    const periodReport = { from: "2026-01-10", to: "2026-01-14" };
    const reply = await handlerWith({ runTurn: async () => ({ text: "Aquí lo tienes.", speaker: "manager", periodReport }) })(msg("informe de esos días"));
    expect(reply).toMatchObject({ documents: [{ name: "informe-comidas-2026-01-10-2026-01-14.pdf" }] });
  });
});

describe("body report", () => {
  const handlerWith = (agent: Agent) => createCoachHandler({ ...training, agent, settings, profiles, formUrl: FORM_URL, logger: logger() });

  it("/cuerpo sends it by code and leaves it in the history", async () => {
    noticeAlreadyShown();
    const reply = (await handlerWith({ runTurn: async () => { throw new Error("no model"); } })(msg("/cuerpo"))) as { text: string; documents: { name: string }[] };
    expect(reply.documents.map((d) => d.name)).toEqual(["informe-corporal-2026-01-15.pdf"]);
    expect(training.messages.unsummarized()).toHaveLength(2);
  });

  it("/cuerpo does not send it while it is paused", async () => {
    noticeAlreadyShown();
    settings.set(BODY_PAUSE_SETTING, "1");
    const reply = (await handlerWith(echoAgent)(msg("/cuerpo"))) as { text: string; documents?: unknown };
    expect(reply.documents).toBeUndefined();
    expect(reply.text).toContain("en pausa");
  });

  it("the weight of the form gets its date, only if it changes", async () => {
    noticeAlreadyShown();
    const form = (weightKg: number) => msg(renderProfileTemplate({ ...complete, weightKg }));
    await handlerWith(echoAgent)(form(61));
    expect(training.measurements.list()).toEqual([]);
    await handlerWith(echoAgent)(form(60));
    expect(training.measurements.list()).toEqual([{ date: "2026-01-15", weightKg: 60 }]);
  });

  it("goes with the reply of the turn that asks for it", async () => {
    noticeAlreadyShown();
    const reply = await handlerWith({ runTurn: async () => ({ text: "Guardado.", speaker: "manager", bodyReport: true }) })(msg("cintura 80"));
    expect(reply).toMatchObject({ text: `${M}Guardado.`, documents: [{ name: "informe-corporal-2026-01-15.pdf" }] });
  });

  it("a failure to prepare it does not lose the reply", async () => {
    noticeAlreadyShown();
    training.pdfs = pdfService(db, USER_ID, { render: async () => { throw new Error("sin memoria"); } });
    const reply = (await handlerWith({ runTurn: async () => ({ text: "Guardado.", speaker: "manager", bodyReport: true }) })(msg("cintura 80"))) as { text: string; documents?: unknown };
    expect(reply.text).toContain("Guardado.");
    expect(reply.text).toContain("/cuerpo");
    expect(reply.documents).toBeUndefined();
  });
});

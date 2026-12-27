import { beforeEach, describe, expect, it } from "vitest";
import type { PhotoAnalysis } from "../src/agents/dietitian/vision.ts";
import type { ChatOptions, ChatReply } from "../src/agents/shared/chat.ts";
import { createProposalTracker } from "../src/agents/shared/proposals.ts";
import { UnreviewedRoutineError } from "../src/agents/trainer/chat.ts";
import type { IncomingMessage, OutgoingMessage } from "../src/channels/channel.ts";
import { START_DISCLAIMER } from "../src/coach.ts";
import { renderProfileTemplate } from "../src/domain/profile-form.ts";
import { createLogger } from "../src/logger.ts";
import { SerialQueue } from "../src/queue.ts";
import {
  createSpecialistHandler,
  ELSEWHERE_REPLY,
  FORM_ELSEWHERE_REPLY,
  MEAL_PHOTO_ELSEWHERE_REPLY,
  UNREVIEWED_ROUTINE_REPLY,
  type SpecialistChat,
  type SpecialistCoachDeps,
} from "../src/specialist-coach.ts";
import { openDatabase } from "../src/storage/db.ts";
import { FoodsRepo } from "../src/storage/repos/foods-repo.ts";
import { MealsRepo } from "../src/storage/repos/meals-repo.ts";
import { MessageRepo } from "../src/storage/repos/message-repo.ts";
import { PlansRepo } from "../src/storage/repos/plans-repo.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { ProposalsRepo } from "../src/storage/repos/proposals-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../src/storage/repos/workouts-repo.ts";

const USER_ID = 111111111;
const NOW = new Date("2026-01-15T12:00:00Z");
const MEAL: PhotoAnalysis = { kind: "meal", description: "Arroz", items: [{ name: "Arroz", englishQuery: "rice", grams: 180 }], confidence: "medium" };
const LABEL: PhotoAnalysis = { kind: "label", description: "Yogur", label: { productName: "Yogur Marca", per100g: { kcal: 61, proteinG: 3.5, carbsG: 4.7, fatG: 3.3 } } };
const image = { data: new Uint8Array([1]), mediaType: "image/jpeg" };

let deps: Omit<SpecialistCoachDeps, "chat" | "messages">;
let history: Record<SpecialistChat, MessageRepo>;
let turns: { text: string; options: ChatOptions | undefined }[];
let answer: () => Promise<ChatReply>;
let analysis: PhotoAnalysis;
let pdf: (id: number) => Promise<{ name: string; content: Uint8Array }>;

beforeEach(() => {
  const db = openDatabase(":memory:");
  turns = [];
  answer = async () => ({ text: "Respuesta", activatedPlanIds: [] });
  pdf = async (id) => ({ name: `plan-${id}.pdf`, content: new Uint8Array([id]) });
  history = { trainer: new MessageRepo(db, USER_ID, "trainer"), dietitian: new MessageRepo(db, USER_ID, "dietitian") };
  const settings = new SettingsRepo(db, USER_ID);
  settings.set("disclaimer_shown_trainer", "x");
  settings.set("disclaimer_shown_dietitian", "x");
  deps = {
    agent: { runTurn: async (text, options) => (turns.push({ text, options }), answer()) },
    queue: new SerialQueue(),
    proposals: createProposalTracker({ repo: new ProposalsRepo(db, USER_ID), now: () => NOW }),
    spend: { beginTurn: () => {} },
    settings,
    profiles: new ProfileRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    meals: new MealsRepo(db, USER_ID),
    foods: new FoodsRepo(db, USER_ID),
    pdfs: { forPlan: (id: number) => pdf(id) } as unknown as SpecialistCoachDeps["pdfs"],
    photos: { analyze: async () => analysis },
    transcriber: { transcribe: async () => "he comido arroz" },
    timezone: "Europe/Madrid",
    logger: createLogger("error", () => {}),
    now: () => NOW,
  };
});

const send = async (chat: SpecialistChat, msg: Partial<IncomingMessage>) =>
  (await createSpecialistHandler({ ...deps, chat, messages: history[chat] })({ userId: USER_ID, chatId: USER_ID, text: "", receivedAt: NOW, ...msg })) as OutgoingMessage;
const said = (chat: SpecialistChat) => history[chat].unsummarized().map((m) => m.message.content);

describe("a specialist's chat", () => {
  it("answers without a label, and shows the health notice once in each chat", async () => {
    deps.settings.delete("disclaimer_shown_trainer");
    deps.settings.delete("disclaimer_shown_dietitian");
    expect((await send("trainer", { text: "hola" })).text).toBe(`${START_DISCLAIMER}\n\nRespuesta`);
    expect((await send("trainer", { text: "hola" })).text).toBe("Respuesta");
    expect((await send("dietitian", { text: "hola" })).text).toBe(`${START_DISCLAIMER}\n\nRespuesta`);
  });

  it("its commands answer without the model, and stay in its history", async () => {
    for (const [chat, text] of [["trainer", "/entreno"], ["trainer", "/pdf"], ["trainer", "/start"], ["dietitian", "/hoy"], ["dietitian", "/today@bot"], ["dietitian", "/pdf"]] as const) {
      expect((await send(chat, { text })).text).not.toBe(ELSEWHERE_REPLY);
    }
    expect(turns).toEqual([]);
    expect(said("trainer")).toHaveLength(6);
  });

  it("without a routine, each one says whom to ask for it", async () => {
    expect((await send("trainer", { text: "/entreno" })).text).toContain("Pídemela");
    expect((await send("dietitian", { text: "/hoy" })).text).toContain("pídesela al entrenador");
  });

  it("the rest of the commands are in the main chat", async () => {
    for (const [chat, text] of [["trainer", "/hoy"], ["dietitian", "/entreno"], ["trainer", "/meta perder peso"], ["dietitian", "/exportar"]] as const) {
      expect((await send(chat, { text })).text).toBe(ELSEWHERE_REPLY);
    }
    expect(turns).toEqual([]);
  });

  it("/start asks for the profile in the main chat while it is missing", async () => {
    expect((await send("trainer", { text: "/start" })).text).toContain("escribe /start en el chat principal");
  });

  it("/pdf sends only its own plan", async () => {
    deps.plans.activate(deps.plans.saveDraft("diet", {}, "Dieta", NOW).id);
    deps.plans.activate(deps.plans.saveDraft("training", {}, "Rutina", NOW).id);
    expect((await send("dietitian", { text: "/pdf" })).documents?.map((d) => d.name)).toEqual(["plan-1.pdf"]);
    expect((await send("trainer", { text: "/pdf" })).documents?.map((d) => d.name)).toEqual(["plan-2.pdf"]);
  });

  it("the PDF of a plan activated in the turn goes with the reply; if it fails, it says so", async () => {
    answer = async () => ({ text: "Activa.", activatedPlanIds: [4] });
    expect((await send("trainer", { text: "sí" })).documents?.map((d) => d.name)).toEqual(["plan-4.pdf"]);
    pdf = async () => Promise.reject(new Error("sin fuente"));
    const failed = await send("trainer", { text: "sí" });
    expect(failed.documents).toBeUndefined();
    expect(failed.text).toContain("el plan sí está activo");
  });

  it("a failure gets a short notice; a routine without review, its reason", async () => {
    answer = async () => Promise.reject(new Error("detalle interno"));
    expect((await send("trainer", { text: "hola" })).text).not.toContain("detalle");
    answer = async () => Promise.reject(new UnreviewedRoutineError(new Error("x")));
    expect((await send("trainer", { text: "rutina" })).text).toBe(UNREVIEWED_ROUTINE_REPLY);
  });

  it("the profile form goes to the main chat", async () => {
    expect((await send("trainer", { attachment: { kind: "file", name: "perfil.txt", content: "x" } })).text).toBe(FORM_ELSEWHERE_REPLY);
    expect((await send("dietitian", { text: renderProfileTemplate(null) })).text).toBe(FORM_ELSEWHERE_REPLY);
  });

  it("a voice note shows what was understood", async () => {
    expect((await send("dietitian", { audio: { data: new Uint8Array([1]) } })).text).toBe("🎤 «he comido arroz»\n\nRespuesta");
    expect(turns[0]?.text).toBe("[Nota de voz] he comido arroz");
  });

  it("the dietitian estimates a meal and keeps a label; the trainer sends both elsewhere", async () => {
    analysis = MEAL;
    expect((await send("dietitian", { image, text: "mi cena" })).text).toBe("Respuesta");
    expect(turns[0]?.text).toContain("Arroz (rice): 180 g");
    expect(turns[0]?.options).toEqual({ stored: "[Foto de una comida] mi cena" });
    expect((await send("trainer", { image })).text).toBe(MEAL_PHOTO_ELSEWHERE_REPLY);
    analysis = LABEL;
    expect((await send("dietitian", { image })).text).toContain("Yogur Marca");
    expect((await send("trainer", { image })).text).toBe(MEAL_PHOTO_ELSEWHERE_REPLY);
    expect(deps.foods.findOwn("yogur marca")).toHaveLength(1);
    expect(turns).toHaveLength(1);
  });

  it("any other photo is described to the agent", async () => {
    analysis = { kind: "other", description: "Una máquina de poleas" };
    await send("trainer", { image, text: "¿cómo va esto?" });
    expect(turns[0]?.text).toMatch(/Una máquina de poleas\.\] ¿cómo va esto\?$/);
  });
});

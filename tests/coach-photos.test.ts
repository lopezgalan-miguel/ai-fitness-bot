import { beforeEach, describe, expect, it } from "vitest";
import type { DietitianAnswer } from "../src/agents/dietitian/agent.ts";
import type { PhotoAnalysis, PhotoInput } from "../src/agents/dietitian/vision.ts";
import type { Agent } from "../src/agents/manager/agent.ts";
import { GENERIC_ERROR_REPLY } from "../src/agents/shared/errors.ts";
import type { IncomingMessage } from "../src/channels/channel.ts";
import { createCoachHandler, type CoachDeps } from "../src/coach.ts";
import type { Profile } from "../src/domain/profile.ts";
import { createLogger } from "../src/logger.ts";
import { openDatabase } from "../src/storage/db.ts";
import { FoodsRepo } from "../src/storage/repos/foods-repo.ts";
import { MealsRepo } from "../src/storage/repos/meals-repo.ts";
import { MessageRepo } from "../src/storage/repos/message-repo.ts";
import { PlansRepo } from "../src/storage/repos/plans-repo.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../src/storage/repos/workouts-repo.ts";
import { pdfService, proactiveStores } from "./helpers/team.ts";

const USER_ID = 111111111;
const NOW = new Date("2026-01-15T12:00:00Z");
const image = { data: new Uint8Array([0xff, 0xd8]), mediaType: "image/jpeg" };
const photo = (caption = ""): IncomingMessage => ({ userId: USER_ID, chatId: USER_ID, text: caption, receivedAt: NOW, image });
const text = (value: string): IncomingMessage => ({ userId: USER_ID, chatId: USER_ID, text: value, receivedAt: NOW });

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
  foodPreferences: [],
  foodExclusions: [],
  weeklyFoodBudgetEur: 60,
  hasDietedBefore: false,
};

let deps: CoachDeps;
let lines: string[];
let analysis: PhotoAnalysis | Error;
let analyzed: PhotoInput[];
let requests: string[];
let dietitianAnswer: () => Promise<DietitianAnswer>;
let turns: string[];

beforeEach(() => {
  const db = openDatabase(":memory:");
  lines = [];
  analyzed = [];
  requests = [];
  turns = [];
  analysis = { kind: "other", description: "Nada" };
  dietitianAnswer = async () => ({ reply: "Arroz con pollo: 540 kcal. ¿La registro?", draftPlanId: null });
  const settings = new SettingsRepo(db, USER_ID);
  settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save(complete);
  const agent: Agent = { runTurn: async (t) => (turns.push(t), { text: "Respuesta del manager", speaker: "manager" }) };
  deps = {
    agent,
    ...proactiveStores(db, USER_ID),
    settings,
    profiles,
    formUrl: null,
    messages: new MessageRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    pdfs: pdfService(db, USER_ID),
    meals: new MealsRepo(db, USER_ID),
    foods: new FoodsRepo(db, USER_ID),
    photos: {
      analyze: async (input) => {
        analyzed.push(input);
        if (analysis instanceof Error) throw analysis;
        return analysis;
      },
    },
    dietitian: { ask: async (request) => (requests.push(request), dietitianAnswer()) },
    timezone: "Europe/Madrid",
    now: () => NOW,
    logger: createLogger("debug", (line) => lines.push(line)),
  };
});

const history = () => deps.messages.unsummarized().map((m) => JSON.stringify(m.message.content));

describe("photos", () => {
  it("a meal goes straight to the dietitian with the vision estimate, and its answer stays in the history", async () => {
    analysis = {
      kind: "meal",
      description: "Plato de arroz con pollo",
      items: [{ name: "Arroz blanco cocido", englishQuery: "rice white cooked", grams: 180 }],
      confidence: "medium",
    };
    const reply = await createCoachHandler(deps)(photo("después del entreno"));
    expect(analyzed).toEqual([{ image: image.data, mediaType: "image/jpeg", caption: "después del entreno" }]);
    expect(requests[0]).toContain("Arroz blanco cocido (rice white cooked): 180 g");
    expect(requests[0]).toContain("confianza media");
    expect(requests[0]).toContain("«después del entreno»");
    expect(turns).toEqual([]);
    expect(reply).toEqual({ text: "🥗 Dietista\nArroz con pollo: 540 kcal. ¿La registro?" });
    expect(history()).toEqual([JSON.stringify("[Foto de una comida] después del entreno"), JSON.stringify("Arroz con pollo: 540 kcal. ¿La registro?")]);
  });

  it("a nutrition label is saved as the user's own food", async () => {
    analysis = {
      kind: "label",
      description: "Etiqueta de un yogur",
      label: { productName: "Yogur natural Marca", per100g: { kcal: 61, proteinG: 3.5, carbsG: 4.7, fatG: 3.3 } },
    };
    const reply = await createCoachHandler(deps)(photo());
    expect(deps.foods.findOwn("yogur natural marca")[0]).toMatchObject({ origin: "user", per100g: { kcal: 61, proteinG: 3.5 } });
    expect(reply).toEqual({
      text:
        "🥗 Dietista\nHe leído la etiqueta de «Yogur natural Marca» y la he guardado en tus alimentos. Por 100 g: 61 kcal, " +
        "3,5 g de proteínas, 4,7 g de hidratos y 3,3 g de grasas. Si algún valor no cuadra con el envase, dímelo y lo corrijo.",
    });
    expect(requests).toEqual([]);
    expect(history()).toHaveLength(2);
  });

  it("anything else goes to the manager with what the photo shows, never the photo itself", async () => {
    analysis = { kind: "other", description: "Una captura de un reloj deportivo" };
    const reply = await createCoachHandler(deps)(photo("mira mi carrera"));
    expect(turns).toEqual([
      "[He enviado una foto que no es una comida ni una etiqueta nutricional. Muestra: Una captura de un reloj deportivo.] mira mi carrera",
    ]);
    expect(reply).toEqual({ text: "🧭 Manager\nRespuesta del manager" });
  });

  it("a failure analysing the photo or in the dietitian gets a short notice, keeps nothing and logs no content", async () => {
    analysis = new Error("vision down");
    expect(await createCoachHandler(deps)(photo("texto-privado"))).toEqual({ text: GENERIC_ERROR_REPLY });

    analysis = { kind: "meal", description: "Plato", items: [{ name: "Arroz", englishQuery: "rice", grams: 100 }], confidence: "low" };
    dietitianAnswer = async () => {
      deps.meals.savePending(
        { description: "Arroz", eatenAt: NOW, items: [], totals: { kcal: 130, proteinG: 2, carbsG: 28, fatG: 0 }, origin: "photo", confidence: "low" },
        NOW,
      );
      throw new Error("provider down");
    };
    expect(await createCoachHandler(deps)(photo("texto-privado"))).toEqual({ text: GENERIC_ERROR_REPLY });
    expect(deps.meals.latestPending()).toBeNull();
    expect(history()).toEqual([]);
    expect(lines.join("")).not.toContain("texto-privado");
  });
});

describe("/hoy", () => {
  it("answers without the model: today's meals and today's training, with the dietitian's label, kept in the history", async () => {
    const reply = await createCoachHandler(deps)(text("/hoy"));
    expect(reply).toEqual({
      text:
        "🥗 Dietista\nHoy aún no has registrado ninguna comida.\nNo tienes una dieta activa con la que compararlo.\n\n" +
        "Entreno de hoy: Todavía no tienes una rutina activa. Si quieres, pídeme que te prepare una y se la encargo al entrenador.",
    });
    expect(turns).toEqual([]);
    expect(history()[0]).toBe(JSON.stringify("/hoy"));
    expect(await createCoachHandler(deps)(text("/hoy@MiBot"))).toMatchObject({ text: expect.stringContaining("Entreno de hoy") });
  });
});

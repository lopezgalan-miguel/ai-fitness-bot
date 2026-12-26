// Phase 5 acceptance (SPEC «Fases de implementación»): photo, estimate, correction and logging work
// end to end, and /hoy adds up. Telegram, the vision model, the dietitian and the manager run for
// real over a test database, with every language model simulated.
import { describe, expect, it } from "vitest";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture, weekOf } from "../../src/agents/dietitian/tests/fixtures.ts";
import { savePlan } from "../../src/agents/dietitian/tools/index.ts";
import { analyzeMealPhoto } from "../../src/agents/dietitian/vision.ts";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { idlePhotoChannel, idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";

const USER_ID = 111111111;

describe("meal photo flow through Telegram", () => {
  it("estimates a photo, takes a correction, logs it only on the user's yes, and /hoy adds it up", async () => {
    const { db, deps } = dietFixture();
    let clock = new Date("2026-01-15T12:00:00Z");
    const now = () => clock;
    // An active diet of 1000 g a day of "Mezcla de prueba" (2162 kcal, 122 P, 283 C, 60 G).
    const diet = await savePlan({ ...deps, now }, { plan: weekOf(1000), reason: "Primera dieta" });
    deps.plans.activate(diet.ok ? diet.planId : -1);

    const visionModel = scriptedModel([
      textResult(
        JSON.stringify({
          kind: "meal",
          description: "Un cuenco de mezcla",
          items: [{ name: "Mezcla de prueba", englishQuery: "test mix", grams: 200 }],
          confidence: "medium",
          label: null,
        }),
      ),
    ]);
    const dietitianModel = scriptedModel([
      // The photo: look the food up and leave the meal pending.
      toolCallResult("lookup_food", { name: "Mezcla de prueba" }),
      toolCallResult("log_meal", {
        mealType: "lunch",
        description: "Cuenco de mezcla",
        items: [{ food: "own:1", grams: 200 }],
        origin: "photo",
        confidence: "medium",
      }),
      textResult("Cuenco de mezcla, unos 200 g: 432 kcal. ¿Lo registro o lo corrijo?"),
      // The correction, asked by the manager: the same pending meal, now 150 g.
      toolCallResult("log_meal", {
        mealType: "lunch",
        mealId: 1,
        description: "Cuenco de mezcla",
        items: [{ food: "own:1", grams: 150, origin: "user" }],
        origin: "photo",
        confidence: "medium",
      }),
      textResult("Corregido: 150 g, 324 kcal. ¿Lo registro?"),
    ]);
    const dietitian = createDietitian({ ...deps, now, model: dietitianModel, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 6 });
    const managerModel = scriptedModel([
      // "Eran 150 g": the manager asks the dietitian to correct meal 1.
      toolCallResult("ask_dietitian", { request: "Corrige la comida pendiente 1 (mealId 1): eran 150 g, no 200 g." }),
      textResult("Corregido: 150 g, 324 kcal. ¿Lo registro?"),
      // "Sí": the manager confirms it.
      toolCallResult("confirm_meal", { mealId: 1 }),
      textResult("Registrada. Llevas 324 kcal hoy."),
    ]);
    const logger = deps.logger;
    const agent = createAgent({
      model: managerModel,
      profiles: deps.profiles,
      messages: new MessageRepo(db, USER_ID),
      goalPhases: deps.goalPhases,
      goals: new GoalsRepo(db, USER_ID),
      plans: deps.plans,
      ...idleTrainingTeam(db, USER_ID),
      meals: deps.meals,
      dietitian,
      criteria: TEST_CRITERIA,
      knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
      logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
      now,
    });

    const photoBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
    const telegram = createFakeTelegram((call) =>
      call.method === "getFile"
        ? { ok: true, result: { file_id: "p", file_unique_id: "u", file_path: "photos/p.jpg" } }
        : call.method === "sendMessage"
          ? { ok: true, result: { message_id: 1, date: 0, chat: { id: call.payload.chat_id, type: "private" }, text: call.payload.text } }
          : { ok: true, result: true },
    );
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger,
      botConfig: telegram.botConfig,
      downloadBinary: async () => photoBytes,
    });
    const settings = new SettingsRepo(db, USER_ID);
    settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    channel.install(
      createCoachHandler({
        ...idleTrainingChannel(db, USER_ID),
        ...idlePhotoChannel(db, USER_ID),
        meals: deps.meals,
        foods: deps.foods,
        photos: { analyze: (input) => analyzeMealPhoto({ model: visionModel, logger }, input) },
        dietitian,
        agent,
        settings,
        profiles: deps.profiles,
        formUrl: null,
        timezone: "Europe/Madrid",
        now,
        logger,
      }),
    );

    // 1. The photo: the vision model saw it, the dietitian estimated it; nothing is logged yet.
    await channel.bot.handleUpdate(
      messageUpdate({ photoSizes: [{ file_id: "p", width: 1280, height: 960 }], caption: "comida" }),
    );
    const visionPrompt = JSON.stringify(visionModel.doGenerateCalls[0]?.prompt);
    expect(visionPrompt).toContain('"type":"file"');
    expect(JSON.stringify(dietitianModel.doGenerateCalls[0]?.prompt)).toContain("Mezcla de prueba (test mix): 200 g");
    expect(deps.meals.listPending()[0]).toMatchObject({ id: 1, totals: { kcal: 432.4 } });
    expect(deps.meals.listConfirmed("2026-01-15", "2026-01-15", "Europe/Madrid")).toEqual([]);

    // 2. The correction, in the next message: the manager sees the pending meal and has it corrected.
    clock = new Date("2026-01-15T12:02:00Z");
    await channel.bot.handleUpdate(messageUpdate({ text: "Eran 150 g" }));
    expect(JSON.stringify(managerModel.doGenerateCalls[0]?.prompt)).toContain("Comida pendiente de confirmar: id 1");
    // The photo turn is in the manager's history, so it knows what "eran 150 g" refers to.
    expect(JSON.stringify(managerModel.doGenerateCalls[0]?.prompt)).toContain("432 kcal. ¿Lo registro o lo corrijo?");
    expect(deps.meals.listPending()[0]).toMatchObject({ id: 1, totals: { kcal: 324.3 } });

    // 3. The yes: confirmed and counted.
    clock = new Date("2026-01-15T12:03:00Z");
    await channel.bot.handleUpdate(messageUpdate({ text: "Sí" }));
    expect(deps.meals.listPending()).toEqual([]);
    expect(deps.meals.listConfirmed("2026-01-15", "2026-01-15", "Europe/Madrid")).toHaveLength(1);

    // 4. /hoy adds it up without the model: 150 g of the mix is 324.3 kcal, 18.3 P, 42.5 C (42.45), 9 G.
    await channel.bot.handleUpdate(messageUpdate({ text: "/hoy" }));
    const replies = telegram.sent().map((c) => c.payload.text);
    expect(replies.slice(0, 3)).toEqual([
      "🥗 Dietista\nCuenco de mezcla, unos 200 g: 432 kcal. ¿Lo registro o lo corrijo?",
      "🥗 Dietista\nCorregido: 150 g, 324 kcal. ¿Lo registro?",
      "🧭 Manager\nRegistrada. Llevas 324 kcal hoy.",
    ]);
    expect(replies[3]).toContain("- 13:00 Comida: Cuenco de mezcla, 324 kcal");
    expect(replies[3]).toContain("Te quedan 1838 kcal, 104 g de proteínas, 240 g de hidratos y 51 g de grasas.");
    expect(managerModel.doGenerateCalls).toHaveLength(4);
  });
});

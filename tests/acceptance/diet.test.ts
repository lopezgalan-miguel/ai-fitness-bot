// Phase 2 acceptance (SPEC «Fases de implementación»):
// - formulas pass hand-calculated tests (tests/domain/nutrition.test.ts and corparex-formulas);
// - a plan outside tolerance or over budget is rejected;
// - activating requires confirmation;
// - a repeated food is resolved from the cache (tests/foods/lookup.test.ts);
// - the shopping list adds up.
// This file drives the whole flow through Telegram with both models simulated.
import { describe, expect, it } from "vitest";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture, weekOf } from "../../src/agents/dietitian/tests/fixtures.ts";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";

const USER_ID = 111111111;

describe("diet flow through Telegram", () => {
  it("routes to the dietitian, rejects a plan out of tolerance, and activates only after confirmation", async () => {
    const { db, deps } = dietFixture();
    let clock = new Date("2026-01-15T10:00:00Z");
    const now = () => clock;

    const dietitianModel = scriptedModel([
      toolCallResult("calculate_requirements", {}),
      toolCallResult("lookup_food", { name: "Mezcla de prueba" }),
      toolCallResult("save_plan", { plan: weekOf(500), reason: "Primera dieta" }), // too far for the code to fit: rejected
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "Primera dieta" }),
      toolCallResult("build_shopping_list", {}),
      textResult("Borrador: 2162 kcal al día; compra semanal 7000 g de Mezcla de prueba, unos 14 €."),
    ]);
    const dietitian = createDietitian({ ...deps, now, model: dietitianModel, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 12 });

    const managerModel = scriptedModel([
      // Turn 1: delegate, then (wrongly) try to activate straight away, then present.
      toolCallResult("ask_dietitian", { request: "Dieta semanal de la fase activa dentro del presupuesto" }),
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("Tu dieta: 2162 kcal al día, unos 14 € a la semana. ¿La activo?"),
      // Turn 2: the user confirms.
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("Dieta activada."),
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
      dietitian,
      criteria: TEST_CRITERIA,
      knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
      logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
      now,
    });
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger, botConfig: telegram.botConfig });
    // An installation already in use: the health notice went out with an earlier message.
    const settings = new SettingsRepo(db, USER_ID);
    settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    channel.install(createCoachHandler({ ...idleTrainingChannel(db, USER_ID), agent, settings, profiles: deps.profiles, formUrl: null, logger }));

    await channel.bot.handleUpdate(messageUpdate({ text: "Hazme la dieta" }));
    // Routing: the dietitian received the manager's request, not the conversation.
    expect(JSON.stringify(dietitianModel.doGenerateCalls[0]?.prompt)).toContain("Dieta semanal de la fase activa");
    expect(JSON.stringify(dietitianModel.doGenerateCalls[0]?.prompt)).not.toContain("Hazme la dieta");
    // The out-of-tolerance plan was rejected with its deviation; the second one became draft 1.
    expect(JSON.stringify(dietitianModel.doGenerateCalls[3]?.prompt)).toContain("fuera de tolerancia");
    expect(deps.plans.getLatestDraft("diet")).toMatchObject({ id: 1, version: 1, status: "draft" });
    // Not active yet: it was just created, and the user has not confirmed.
    expect(deps.plans.getActive("diet")).toBeNull();

    clock = new Date("2026-01-15T10:05:00Z");
    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, actívala" }));
    expect(deps.plans.getActive("diet")).toMatchObject({ id: 1, version: 1 });

    const replies = telegram.sent().map((c) => c.payload.text);
    expect(replies).toEqual(["🥗 Dietista\nTu dieta: 2162 kcal al día, unos 14 € a la semana. ¿La activo?", "🧭 Manager\nDieta activada."]);
  });

  it("with the interview pending, warns first and makes a generic diet only after the user's yes", async () => {
    const { db, deps } = dietFixture({ smartGoal: false });
    let clock = new Date("2026-01-15T10:00:00Z");
    const now = () => clock;
    const dietitianModel = scriptedModel([
      // Turn 1: the manager skipped the warning; save_plan refuses.
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "Primera dieta" }),
      textResult("No guardo la dieta: falta el objetivo SMART. Pregunta si quiere una genérica."),
      // Turn 2: the user accepted a generic diet.
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "Dieta genérica" }),
      textResult("Borrador genérico listo."),
    ]);
    const dietitian = createDietitian({ ...deps, now, model: dietitianModel, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 6 });
    const managerModel = scriptedModel([
      toolCallResult("ask_dietitian", { request: "Dieta semanal" }),
      textResult("Aún no hemos fijado tu objetivo SMART. ¿Te preparo una dieta genérica mientras tanto?"),
      toolCallResult("ask_dietitian", { request: "Dieta semanal genérica", generic: true }),
      textResult("Aquí tienes una dieta genérica. ¿La activo?"),
    ]);
    const agent = createAgent({
      model: managerModel,
      profiles: deps.profiles,
      messages: new MessageRepo(db, USER_ID),
      goalPhases: deps.goalPhases,
      goals: deps.goals,
      plans: deps.plans,
      ...idleTrainingTeam(db, USER_ID),
      dietitian,
      criteria: TEST_CRITERIA,
      knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
      logger: deps.logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
      now,
    });
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: deps.logger, botConfig: telegram.botConfig });
    // An installation already in use: the health notice went out with an earlier message.
    const settings = new SettingsRepo(db, USER_ID);
    settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    channel.install(createCoachHandler({ ...idleTrainingChannel(db, USER_ID), agent, settings, profiles: deps.profiles, formUrl: null, logger: deps.logger }));

    await channel.bot.handleUpdate(messageUpdate({ text: "Hazme la dieta" }));
    expect(JSON.stringify(managerModel.doGenerateCalls[0]?.prompt)).toContain("Entrevista pendiente: falta objetivo SMART confirmado");
    expect(JSON.stringify(dietitianModel.doGenerateCalls[1]?.prompt)).toContain("entrevista con el usuario no está completa");
    expect(deps.plans.getLatestDraft("diet")).toBeNull();

    clock = new Date("2026-01-15T10:05:00Z");
    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, una genérica" }));
    expect(deps.plans.getLatestDraft("diet")?.content).toMatchObject({ generic: true });
    expect(telegram.sent().map((c) => c.payload.text)).toEqual([
      "🥗 Dietista\nAún no hemos fijado tu objetivo SMART. ¿Te preparo una dieta genérica mientras tanto?",
      "🥗 Dietista\nAquí tienes una dieta genérica. ¿La activo?",
    ]);
  });

  it("rejects a plan over the weekly budget", async () => {
    const { deps } = dietFixture();
    deps.profiles.save({ ...deps.profiles.get(), weeklyFoodBudgetEur: 10 });
    const model = scriptedModel([toolCallResult("save_plan", { plan: weekOf(1000), reason: "x" }), textResult("Me paso del presupuesto.")]);
    const answer = await createDietitian({ ...deps, model, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 5 }).ask("dieta");
    expect(answer.draftPlanId).toBeNull();
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toMatch(/presupuesto semanal: 14/);
  });
});

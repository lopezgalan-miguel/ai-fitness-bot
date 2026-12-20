// Phase 1 acceptance: completing /start leaves the profile and the goal phases saved.
import { describe, expect, it } from "vitest";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler, START_DISCLAIMER } from "../../src/coach.ts";
import { missingProfileFields } from "../../src/domain/profile.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../helpers/mock-model.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

// Fictitious profile, never the author's data.
const fictitiousProfile = {
  goal: "Ganar fuerza en seis meses",
  sex: "F",
  birthDate: "1992-04-10",
  heightCm: 168,
  weightKg: 61,
  activityLevel: "moderate",
  experience: "intermediate",
  trainingDays: ["mon", "wed", "fri"],
  equipment: ["barra", "mancuernas"],
  foodPreferences: ["legumbres"],
  foodExclusions: [],
  weeklyFoodBudgetEur: 60,
};

const fictitiousPhases = {
  finalGoal: "Ganar fuerza sin ganar grasa",
  phases: [
    { name: "Recomposición", focus: "Fuerza con mantenimiento calórico", energy: "maintenance", approxWeeks: 12 },
    { name: "Fuerza", focus: "Subir cargas con superávit ligero", energy: "surplus", approxWeeks: 12 },
  ],
};

describe("onboarding through /start", () => {
  it("interviews the user and saves the profile and the goal phases", async () => {
    const db = openDatabase(":memory:");
    const profiles = new ProfileRepo(db, USER_ID);
    const goalPhases = new GoalPhasesRepo(db, USER_ID);
    const logger = createLogger("error", () => {});
    const model = scriptedModel([
      toolCallResult("get_profile", {}),
      textResult("¡Hola! Vamos a crear tu perfil. ¿Cuál es tu objetivo?"),
      toolCallResult("update_profile", fictitiousProfile),
      textResult("Perfil guardado. Te propongo dos fases: recomposición y fuerza. ¿Te encajan?"),
      toolCallResult("set_goal_phases", fictitiousPhases),
      textResult("Fases guardadas. ¿Preparamos tu dieta y tu rutina?"),
    ]);
    const agent = createAgent({
      model,
      profiles,
      messages: new MessageRepo(db, USER_ID),
      goalPhases,
      goals: new GoalsRepo(db, USER_ID),
      plans: new PlansRepo(db, USER_ID),
      dietitian: { ask: async () => ({ reply: "", draftPlanId: null }) },
      criteria: null,
      knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
      logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
    });
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger,
      botConfig: telegram.botConfig,
    });
    channel.install(createCoachHandler({ agent, settings: new SettingsRepo(db, USER_ID), logger }));

    await channel.bot.handleUpdate(messageUpdate({ text: "/start" }));
    await channel.bot.handleUpdate(
      messageUpdate({ text: "Quiero ganar fuerza. Mujer, 10/04/1992, 1,68 y 61 kg..." }),
    );
    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, me encajan" }));

    const replies = telegram.sent().map((c) => c.payload.text);
    expect(replies[0]).toContain(START_DISCLAIMER);
    expect(replies[0]).toContain("¿Cuál es tu objetivo?");
    expect(replies[1]).toMatch(/dos fases/);
    expect(replies[2]).toBe("🧭 Manager\nFases guardadas. ¿Preparamos tu dieta y tu rutina?");
    expect(profiles.get()).toEqual(fictitiousProfile);
    expect(goalPhases.get()).toEqual({ ...fictitiousPhases, activePhase: 0 });
    expect(missingProfileFields(profiles.get())).toEqual([]);
    expect(systemPromptOf(model, 0)).toMatch(/Sin perfil/);
  });
});

// Phase 1 acceptance: completing /start leaves the profile and the goal phases saved.
// Since the profile form, the profile comes from the form (Mini App or .txt) and the phases from the manager.
import { describe, expect, it } from "vitest";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler, FILE_BUTTON, START_DISCLAIMER } from "../../src/coach.ts";
import { renderProfileTemplate } from "../../src/domain/profile-form.ts";
import type { Profile } from "../../src/domain/profile.ts";
import { missingProfileFields } from "../../src/domain/profile.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";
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
  hasDietedBefore: false,
};

const fictitiousPhases = {
  finalGoal: "Ganar fuerza sin ganar grasa",
  phases: [
    { name: "Recomposición", focus: "Fuerza con mantenimiento calórico", energy: "maintenance", approxWeeks: 12 },
    { name: "Fuerza", focus: "Subir cargas con superávit ligero", energy: "surplus", approxWeeks: 12 },
  ],
};

const FORM_URL = "https://example.org/perfil.html";

function setup(model: ReturnType<typeof scriptedModel>, telegramRespond?: Parameters<typeof createFakeTelegram>[0]) {
  const db = openDatabase(":memory:");
  const profiles = new ProfileRepo(db, USER_ID);
  const goalPhases = new GoalPhasesRepo(db, USER_ID);
  const logger = createLogger("error", () => {});
  const agent = createAgent({
    model,
    profiles,
    messages: new MessageRepo(db, USER_ID),
    goalPhases,
    goals: new GoalsRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    ...idleTrainingTeam(db, USER_ID),
    dietitian: { ask: async () => ({ reply: "", draftPlanId: null }) },
    criteria: null,
    knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
    logger,
    maxSteps: 8,
    historyMaxMessages: 30,
    timezone: "Europe/Madrid",
  });
  const telegram = createFakeTelegram(telegramRespond);
  const files = new Map<string, string>();
  const channel = new TelegramChannel({
    token: TEST_TOKEN,
    allowedUserId: ALLOWED_USER_ID,
    logger,
    botConfig: telegram.botConfig,
    downloadFile: async (path) => files.get(path) ?? "",
  });
  channel.install(createCoachHandler({ ...idleTrainingChannel(db, USER_ID), agent, settings: new SettingsRepo(db, USER_ID), profiles, formUrl: FORM_URL, logger }));
  return { channel, telegram, profiles, goalPhases, files };
}

describe("onboarding through /start", () => {
  it("collects the profile with the form, then agrees the goal phases with the manager", async () => {
    const model = scriptedModel([
      textResult("Perfil guardado. Te propongo dos fases: recomposición y fuerza. ¿Te encajan?"),
      toolCallResult("set_goal_phases", fictitiousPhases),
      textResult("Fases guardadas. ¿Preparamos tu dieta y tu rutina?"),
    ]);
    const { channel, telegram, profiles, goalPhases } = setup(model);

    // /start: notice and the form button, answered by code.
    await channel.bot.handleUpdate(messageUpdate({ text: "/start" }));
    expect(model.doGenerateCalls).toHaveLength(0);
    const first = telegram.sent()[0]!.payload;
    expect(first.text).toContain(START_DISCLAIMER);
    expect(first.reply_markup).toMatchObject({ keyboard: [[{ web_app: { url: FORM_URL } }], [{ text: FILE_BUTTON }]] });

    // The Mini App sends the form: saved by code, then one turn of the manager, buttons removed.
    await channel.bot.handleUpdate(messageUpdate({ webAppData: JSON.stringify(fictitiousProfile) }));
    expect(profiles.get()).toEqual(fictitiousProfile);
    expect(missingProfileFields(profiles.get())).toEqual([]);
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("formulario del perfil");
    expect(systemPromptOf(model, 0)).toMatch(/Perfil completo/);
    expect(telegram.sent()[1]!.payload.reply_markup).toEqual({ remove_keyboard: true });

    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, me encajan" }));
    expect(telegram.sent()[2]!.payload.text).toBe("🧭 Manager\nFases guardadas. ¿Preparamos tu dieta y tu rutina?");
    expect(goalPhases.get()).toEqual({ ...fictitiousPhases, activePhase: 0 });
  });

  it("without the form, sends the .txt and reads it back when the user attaches it", async () => {
    const model = scriptedModel([textResult("Perfil guardado. Hablemos de tus fases.")]);
    const { channel, telegram, profiles, files } = setup(model, (call) =>
      call.method === "getFile"
        ? { ok: true, result: { file_id: "doc-1", file_unique_id: "doc-u", file_path: "documents/perfil.txt" } }
        : call.method === "sendMessage"
          ? { ok: true, result: { message_id: 1, date: 0, chat: { id: call.payload.chat_id, type: "private" }, text: call.payload.text } }
          : { ok: true, result: true },
    );
    await channel.bot.handleUpdate(messageUpdate({ text: FILE_BUTTON }));
    expect(telegram.calls.map((c) => c.method)).toContain("sendDocument");

    files.set("documents/perfil.txt", renderProfileTemplate(fictitiousProfile as Profile));
    await channel.bot.handleUpdate(messageUpdate({ document: { file_name: "perfil.txt", file_size: 1500, mime_type: "text/plain" } }));
    expect(profiles.get()).toEqual(fictitiousProfile);
    expect(model.doGenerateCalls).toHaveLength(1);
  });
});

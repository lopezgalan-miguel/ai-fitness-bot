// Phase 1 acceptance: completing /start leaves the profile saved.
import { describe, expect, it } from "vitest";
import { createAgent } from "../../src/agent/agent.ts";
import { loadKnowledge } from "../../src/agent/context.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler, START_DISCLAIMER } from "../../src/coach.ts";
import { missingProfileFields } from "../../src/domain/profile.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../helpers/mock-model.ts";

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
};

describe("onboarding through /start", () => {
  it("interviews the user and saves the profile", async () => {
    const db = openDatabase(":memory:");
    const profiles = new ProfileRepo(db);
    const logger = createLogger("error", () => {});
    const model = scriptedModel([
      toolCallResult("get_profile", {}),
      textResult("¡Hola! Vamos a crear tu perfil. ¿Cuál es tu objetivo?"),
      toolCallResult("update_profile", fictitiousProfile),
      textResult("Perfil guardado. ¿Preparamos tu dieta y tu rutina?"),
    ]);
    const agent = createAgent({
      model,
      profiles,
      messages: new MessageRepo(db),
      knowledge: loadKnowledge(new URL("../../knowledge", import.meta.url).pathname),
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
    channel.install(createCoachHandler({ agent, settings: new SettingsRepo(db), logger }));

    await channel.bot.handleUpdate(messageUpdate({ text: "/start" }));
    await channel.bot.handleUpdate(
      messageUpdate({ text: "Quiero ganar fuerza. Mujer, 10/04/1992, 1,68 y 61 kg..." }),
    );

    const replies = telegram.sent().map((c) => c.payload.text);
    expect(replies[0]).toContain(START_DISCLAIMER);
    expect(replies[0]).toContain("¿Cuál es tu objetivo?");
    expect(replies[1]).toBe("Perfil guardado. ¿Preparamos tu dieta y tu rutina?");
    expect(profiles.get()).toEqual(fictitiousProfile);
    expect(missingProfileFields(profiles.get())).toEqual([]);
    expect(systemPromptOf(model, 0)).toMatch(/Sin perfil/);
  });
});

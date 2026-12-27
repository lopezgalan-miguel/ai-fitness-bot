import { beforeEach, describe, expect, it } from "vitest";
import type { Agent } from "../src/agents/manager/agent.ts";
import type { EmailRequest, EmailResult } from "../src/email/service.ts";
import { createCoachHandler, type CoachDeps } from "../src/coach.ts";
import type { Profile } from "../src/domain/profile.ts";
import { createLogger } from "../src/logger.ts";
import { openDatabase } from "../src/storage/db.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { idleTrainingChannel } from "./helpers/team.ts";

const USER_ID = 111111111;
const complete: Profile = {
  goal: "Ganar fuerza", sex: "F", birthDate: "1992-04-10", heightCm: 168, weightKg: 61, activityLevel: "moderate",
  experience: "beginner", trainingDays: ["mon", "thu"], equipment: ["mancuernas"], foodPreferences: [], foodExclusions: [],
  weeklyFoodBudgetEur: 60, hasDietedBefore: false,
};

let deps: CoachDeps;
let turns: string[];
let requests: EmailRequest[];
let result: EmailResult;

beforeEach(() => {
  const db = openDatabase(":memory:");
  turns = [];
  requests = [];
  result = { ok: true, sent: ["la dieta", "la rutina"], missing: [] };
  const settings = new SettingsRepo(db, USER_ID);
  settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save(complete);
  const agent: Agent = { runTurn: async (t) => (turns.push(t), { text: "Apuntado.", speaker: "manager" }) };
  deps = {
    ...idleTrainingChannel(db, USER_ID),
    agent, settings, profiles, formUrl: null,
    emailer: { send: async (request) => (requests.push(request), result) },
    logger: createLogger("error", () => {}),
  };
});
const ask = async (text: string) => {
  const reply = await createCoachHandler(deps)({ userId: USER_ID, chatId: USER_ID, text, receivedAt: new Date("2026-01-15T12:00:00Z") });
  return typeof reply === "string" || reply === null ? reply : reply.text;
};

describe("/correo", () => {
  it.each(["/correo", "/email", "/correo@test_bot"])("%s sends everything without the model", async (command) => {
    expect(await ask(command)).toContain("Te he enviado por correo la dieta y la rutina.");
    expect(requests).toEqual([{ parts: ["diet", "routine", "history", "body"] }]);
    expect(turns).toEqual([]);
  });

  it("with something after it, the manager chooses what to send", async () => {
    await ask("/correo solo la dieta");
    expect(turns).toEqual(["Envíame por correo: solo la dieta"]);
    expect(requests).toEqual([]);
  });

  it("tells what did not go, and never says it was sent when it was not", async () => {
    result = { ok: true, sent: ["la dieta"], missing: ["la rutina: no tienes ninguna activa"] };
    expect(await ask("/correo")).toContain("No va:\n- la rutina: no tienes ninguna activa.");
    result = { ok: false, error: "No se ha podido enviar el correo." };
    expect(await ask("/correo")).not.toContain("Te he enviado");
  });

  it("says what is missing without an account", async () => {
    deps.emailer = null;
    expect(await ask("/correo la dieta")).toContain("GMAIL_USER");
    expect(turns).toEqual([]);
  });
});

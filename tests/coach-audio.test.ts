import { beforeEach, describe, expect, it } from "vitest";
import type { Agent } from "../src/agents/manager/agent.ts";
import { SpendLimitError } from "../src/agents/shared/spend.ts";
import type { IncomingMessage } from "../src/channels/channel.ts";
import { AUDIO_FAILED_REPLY, AUDIO_OFF_REPLY, AUDIO_UNHEARD_REPLY, createCoachHandler, START_DISCLAIMER, type CoachDeps } from "../src/coach.ts";
import type { Profile } from "../src/domain/profile.ts";
import { createLogger } from "../src/logger.ts";
import { openDatabase } from "../src/storage/db.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../src/storage/repos/settings-repo.ts";
import { idleTrainingChannel } from "./helpers/team.ts";

const USER_ID = 111111111;
const data = new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
const voice = (caption = ""): IncomingMessage => ({
  userId: USER_ID, chatId: USER_ID, text: caption, receivedAt: new Date("2026-01-15T12:00:00Z"), audio: { data },
});
const complete: Profile = {
  goal: "Ganar fuerza", sex: "F", birthDate: "1992-04-10", heightCm: 168, weightKg: 61, activityLevel: "moderate",
  experience: "beginner", trainingDays: ["mon", "thu"], equipment: ["mancuernas"], foodPreferences: [], foodExclusions: [],
  weeklyFoodBudgetEur: 60, hasDietedBefore: false,
};

let deps: CoachDeps;
let turns: string[];
let heard: Uint8Array[];
let transcript: string | null | Error;

beforeEach(() => {
  const db = openDatabase(":memory:");
  turns = [];
  heard = [];
  transcript = "He hecho press banca 4x8 con 80";
  const settings = new SettingsRepo(db, USER_ID);
  settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save(complete);
  const agent: Agent = { runTurn: async (t) => (turns.push(t), { text: "Apuntado.", speaker: "manager" }) };
  deps = {
    ...idleTrainingChannel(db, USER_ID),
    agent, settings, profiles, formUrl: null,
    transcriber: {
      transcribe: async (audio) => {
        heard.push(audio);
        if (transcript instanceof Error) throw transcript;
        return transcript;
      },
    },
    logger: createLogger("error", () => {}),
  };
});
const ask = async (msg: IncomingMessage) => {
  const reply = await createCoachHandler(deps)(msg);
  return typeof reply === "string" || reply === null ? reply : reply.text;
};

describe("voice notes", () => {
  it("go to the manager as what the user says, and the reply shows what was understood", async () => {
    const reply = await ask(voice());
    expect(heard).toEqual([data]);
    expect(turns).toEqual(["[Nota de voz] He hecho press banca 4x8 con 80"]);
    expect(reply).toMatch(/^🎤 «He hecho press banca 4x8 con 80»\n\n[\s\S]*Apuntado\.$/);
  });

  it("keep the caption of a forwarded audio", async () => {
    await ask(voice("lo de ayer"));
    expect(turns).toEqual(["[Nota de voz] He hecho press banca 4x8 con 80\nlo de ayer"]);
  });

  it("still show what was understood when the turn fails, so the user need not guess", async () => {
    deps.agent = { runTurn: async () => { throw new Error("x"); } };
    expect(await ask(voice())).toContain("🎤 «He hecho press banca 4x8 con 80»");
  });

  it.each([
    ["nothing is heard", null, AUDIO_UNHEARD_REPLY],
    ["the transcription fails", new Error("x"), AUDIO_FAILED_REPLY],
  ])("say so when %s, without the manager", async (_name, result, expected) => {
    transcript = result;
    expect(await ask(voice())).toBe(expected);
    expect(turns).toEqual([]);
  });

  it("explain the daily limit as in any other turn", async () => {
    transcript = new SpendLimitError("daily", 200);
    expect(await ask(voice())).toMatch(/tope de 200 llamadas/);
  });

  it("say how to turn them on when no model is configured", async () => {
    deps.transcriber = null;
    expect(await ask(voice())).toBe(AUDIO_OFF_REPLY);
    expect(turns).toEqual([]);
  });

  it("on an empty profile get the form first, without spending a call", async () => {
    const db = openDatabase(":memory:");
    deps = { ...deps, settings: new SettingsRepo(db, USER_ID), profiles: new ProfileRepo(db, USER_ID) };
    expect(await ask(voice())).toContain(START_DISCLAIMER);
    expect(heard).toEqual([]);
  });
});

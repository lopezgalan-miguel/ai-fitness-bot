// Phase 7 acceptance (SPEC «Fases de implementación»): a reminder asked for by chat arrives at its
// time in Europe/Madrid and survives a restart; the weekly check-in consults the specialists and is
// stored. Telegram, the manager, the dietitian and the scheduler run for real, over a database in a
// file, with every language model simulated.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture } from "../../src/agents/dietitian/tests/fixtures.ts";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { SerialQueue } from "../../src/queue.ts";
import { createScheduler } from "../../src/scheduler/scheduler.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";

const USER_ID = ALLOWED_USER_ID;

/** Starts the bot over the database file, as each start of the process does. */
function boot(path: string, now: () => Date, models: { manager: ReturnType<typeof scriptedModel>; dietitian: ReturnType<typeof scriptedModel> }) {
  const db = openDatabase(path);
  const { deps } = dietFixture();
  const channelDeps = idleTrainingChannel(db, USER_ID);
  const team = idleTrainingTeam(db, USER_ID);
  const { logger } = deps;
  const profiles = new ProfileRepo(db, USER_ID);
  const goals = new GoalsRepo(db, USER_ID);
  const goalPhases = new GoalPhasesRepo(db, USER_ID);
  const trainerRequests: string[] = [];
  const agent = createAgent({
    ...team,
    model: models.manager,
    profiles,
    goals,
    goalPhases,
    messages: channelDeps.messages,
    plans: channelDeps.plans,
    dietitian: createDietitian({
      ...deps, profiles, goals, goalPhases, plans: channelDeps.plans, meals: channelDeps.meals, now,
      model: models.dietitian, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 6,
    }),
    trainer: {
      ask: async (request) => {
        trainerRequests.push(request);
        return { reply: "La rutina sigue igual.", draftPlanId: null, injuryRelated: false };
      },
    },
    criteria: TEST_CRITERIA,
    knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
    logger, maxSteps: 8, historyMaxMessages: 30, timezone: "Europe/Madrid", now,
  });
  const telegram = createFakeTelegram();
  const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger, botConfig: telegram.botConfig });
  const queue = new SerialQueue();
  channel.install(createCoachHandler({ ...channelDeps, agent, profiles, formUrl: null, queue, now, logger }));
  const scheduler = createScheduler({ proposals: { delivered: () => {} }, ...channelDeps, reports: async () => ({ text: "", documents: [] }), profiles, queue, now, logger, send: (message) => channel.send(ALLOWED_USER_ID, message) });
  return {
    db, scheduler, trainerRequests, profiles, ...channelDeps,
    say: (text: string) => channel.bot.handleUpdate(messageUpdate({ text })),
    replies: () => telegram.sent().map((call) => String(call.payload.text)),
  };
}

describe("proactivity through Telegram", () => {
  it("sends a reminder asked for by chat after a restart, and closes a check-in with both specialists", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "fitness-bot-")), "bot.sqlite");
    // Thursday 15 January 2026, 13:00 in Madrid.
    let clock = new Date("2026-01-15T12:00:00Z");
    const now = () => clock;

    // 1. The user asks for a reminder; the bot stops.
    const before = boot(path, now, {
      manager: scriptedModel([toolCallResult("set_reminder", { type: "meal", time: "14:30", text: "A comer" }), textResult("Hecho: todos los días a las 14:30.")]),
      dietitian: scriptedModel([]),
    });
    before.profiles.save({ ...dietFixture().deps.profiles.get(), goal: "Perder grasa" });
    before.settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    before.settings.set("profile_keyboard_shown", "2026-01-01T00:00:00.000Z");
    before.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false }, clock);
    await before.say("Avísame para comer a las 14:30");
    expect(before.replies()).toEqual(["🧭 Manager\nHecho: todos los días a las 14:30."]);
    before.db.close();

    // 2. A new process: the reminder arrives at 14:30 in Madrid, not before, and once.
    const managerModel = scriptedModel([
      toolCallResult("record_checkin_answers", { weightKg: 60.4, energy: 4, sleep: 3 }),
      toolCallResult("ask_dietitian", { request: "Valora la semana y propón un ajuste, o ninguno." }),
      toolCallResult("ask_trainer", { request: "Valora la semana y propón un ajuste, o ninguno." }),
      toolCallResult("save_checkin", { summary: "Semana estable.", adjustments: [] }),
      textResult("Semana estable: seguimos igual."),
    ]);
    const dietitianModel = scriptedModel([textResult("La dieta sigue igual.")]);
    const after = boot(path, now, { manager: managerModel, dietitian: dietitianModel });
    clock = new Date("2026-01-15T13:29:50Z");
    await after.scheduler.tick();
    expect(after.replies()).toEqual([]);
    for (const iso of ["2026-01-15T13:30:20Z", "2026-01-15T13:30:50Z"]) {
      clock = new Date(iso);
      await after.scheduler.tick();
    }
    expect(after.replies()).toEqual(["🥗 Dietista\nA comer"]);

    // 3. Sunday at 9:00: the check-in. The profile must be complete for it.
    clock = new Date("2026-01-18T08:00:20Z");
    await after.scheduler.tick();
    expect(after.replies()[1]).toMatch(/^🧭 Manager\nToca el check-in semanal/);

    // 4. The answer: the weight is saved, both specialists see the figures, and it is stored.
    clock = new Date("2026-01-18T08:10:00Z");
    await after.say("60,4 kg, energía 4, sueño 3");
    expect(after.replies()[2]).toBe("🧭 Manager\nSemana estable: seguimos igual.");
    // The manager reads the check-in it is an answer to.
    expect(JSON.stringify(managerModel.doGenerateCalls[0]?.prompt)).toContain("Toca el check-in semanal");
    expect(JSON.stringify(dietitianModel.doGenerateCalls[0]?.prompt)).toContain("Peso de hoy: 60,4 kg");
    expect(after.trainerRequests[0]).toContain("Peso de hoy: 60,4 kg");
    expect(after.profiles.get()?.weightKg).toBe(60.4);
    expect(after.checkins.recent(1)).toEqual([expect.objectContaining({ date: "2026-01-18", status: "done", summary: "Semana estable." })]);
    after.db.close();
  });
});

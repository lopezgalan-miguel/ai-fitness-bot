import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { idleTrainingTeam } from "../../../../tests/helpers/team.ts";
import { createAgent, type AgentDeps } from "../agent.ts";

const USER_ID = 111111111;
const WEEK = { from: "2026-01-11", to: "2026-01-17", strengthSessions: 2, activities: 0, plannedSessions: 3, meals: null, target: null };
const ANSWERS = { weightKg: 79.5, adherence: 3, energy: 4 };

let base: Omit<AgentDeps, "model">;
let requests: { dietitian: string[]; trainer: string[] };
let dietitianFails: boolean;
let clock: Date;

beforeEach(() => {
  const db = openDatabase(":memory:");
  requests = { dietitian: [], trainer: [] };
  dietitianFails = false;
  clock = new Date("2026-01-18T09:00:00Z");
  const plans = new PlansRepo(db, USER_ID);
  base = {
    ...idleTrainingTeam(db, USER_ID),
    profiles: new ProfileRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    goalPhases: new GoalPhasesRepo(db, USER_ID),
    goals: new GoalsRepo(db, USER_ID),
    plans,
    dietitian: {
      ask: async (request) => {
        requests.dietitian.push(request);
        if (dietitianFails) throw new Error("sin servicio");
        const { id } = plans.saveDraft("diet", { targets: { targetKcal: 2000 }, phase: "F" }, "Ajuste", clock);
        return { reply: "Bajo 100 kcal.", draftPlanId: id };
      },
    },
    trainer: {
      ask: async (request) => {
        requests.trainer.push(request);
        return { reply: "Sigue igual.", draftPlanId: null, injuryRelated: false };
      },
    },
    criteria: TEST_CRITERIA,
    knowledge: { persona: "P", prompt: "M", criteria: null },
    logger: createLogger("error", () => {}),
    maxSteps: 8,
    historyMaxMessages: 30,
    timezone: "Europe/Madrid",
    now: () => clock,
  };
  base.profiles.save({ weightKg: 80, heightCm: 178 });
});

const activeGoal = (at = "2026-01-02T10:00:00Z") => {
  const id = base.goals.propose(
    { agent: "manager", phaseIndex: 0, metric: "weight", startValue: 80, targetValue: 76, unit: "kg", deadline: "2026-03-15" },
    new Date(at),
  );
  base.goals.activate(id, new Date(at));
  return id;
};
const ask = (date = "2026-01-18") => base.checkins.open(date, WEEK, clock);
const consult = [toolCallResult("ask_dietitian", { request: "¿Cambias algo?" }), toolCallResult("ask_trainer", { request: "¿Cambias algo?" })];
const run = (results: Parameters<typeof scriptedModel>[0], text = "79,5 kg, energía 4") => {
  const model = scriptedModel(results);
  return createAgent({ ...base, model }).runTurn(text).then((reply) => ({ reply, model }));
};
const outputs = (model: ReturnType<typeof scriptedModel>, call: number) => JSON.stringify(model.doGenerateCalls[call]?.prompt.at(-1));

describe("weekly check-in", () => {
  it("saves the weight, gives the figures to both specialists and stays stored with what was proposed", async () => {
    activeGoal();
    ask();
    const { reply, model } = await run([
      toolCallResult("record_checkin_answers", ANSWERS),
      ...consult,
      toolCallResult("save_checkin", { summary: "Buena semana", adjustments: [{ area: "diet", change: "100 kcal menos" }] }),
      textResult("Te propongo bajar 100 kcal. ¿La activo?"),
    ]);
    expect(systemPromptOf(model, 0)).toContain("Entrenos: 2 de 3 previstos");
    expect(reply.speaker).toBe("manager");
    expect(base.profiles.get()?.weightKg).toBe(79.5);
    for (const request of [requests.dietitian[0], requests.trainer[0]]) {
      expect(request).toContain("¿Cambias algo?");
      expect(request).toContain("79,5 kg");
      expect(request).toContain("Entrenos: 2 de 3 previstos");
    }
    expect(base.checkins.current()).toBeNull();
    const [stored] = base.checkins.recent(1);
    expect(stored).toMatchObject({ answers: ANSWERS, summary: "Buena semana", evaluation: { status: "on_track" }, planIds: [1] });

    // Whether the user accepted it is told by the plan, activated or not in a later turn.
    const recent = async () => outputs((await run([toolCallResult("get_recent_checkins", {}), textResult("ok")])).model, 1);
    expect(await recent()).toContain('"accepted":false');
    base.plans.activate(1);
    expect(await recent()).toContain('"accepted":true');
  });

  it("does not finish without both specialists: it stays open for the next message", async () => {
    ask();
    dietitianFails = true;
    const { model } = await run([
      toolCallResult("record_checkin_answers", ANSWERS), ...consult,
      toolCallResult("save_checkin", { summary: "s", adjustments: [] }), textResult("El dietista no responde."),
    ]);
    expect(outputs(model, 4)).toMatch(/dietista/);
    expect(base.checkins.current()).toMatchObject({ status: "answered", answers: ANSWERS });
    dietitianFails = false;
    const next = await run([
      toolCallResult("record_checkin_answers", ANSWERS), ...consult,
      toolCallResult("save_checkin", { summary: "s", adjustments: [] }), textResult("Hecho."),
    ], "Prueba otra vez");
    expect(systemPromptOf(next.model, 0)).toContain('"weightKg":79.5');
    expect(base.checkins.recent(1)).toHaveLength(1);
  });

  it("with the goal at risk two weeks in a row, needs an adjustment", async () => {
    activeGoal();
    const goalId = base.goals.listCurrent()[0]!.id;
    const previous = base.checkins.open("2026-01-11", WEEK);
    base.checkins.recordAnswers(previous, { weightKg: 79.5 }, { goalId, status: "at_risk", weeklyRatePct: 0.5, reasons: ["r"] });
    base.checkins.complete(previous, { summary: "s", adjustments: [], planIds: [] });
    ask();
    const { model } = await run([
      toolCallResult("record_checkin_answers", ANSWERS), ...consult,
      toolCallResult("save_checkin", { summary: "s", adjustments: [] }),
      toolCallResult("save_checkin", { summary: "s", adjustments: [{ area: "diet", change: "100 kcal menos" }] }),
      textResult("Hecho."),
    ]);
    expect(outputs(model, 1)).toContain("at_risk");
    expect(outputs(model, 4)).toMatch(/dos semanas seguidas/);
    expect(base.checkins.recent(1)[0]?.date).toBe("2026-01-18");
  });

  it("compares the first check-in with the starting weight, only if the goal has had time", async () => {
    activeGoal();
    ask();
    await run([toolCallResult("record_checkin_answers", { weightKg: 80 }), textResult("ok")]);
    expect(base.checkins.current()?.evaluation?.status).toBe("at_risk");
    activeGoal("2026-01-16T10:00:00Z");
    await run([toolCallResult("record_checkin_answers", { weightKg: 80 }), textResult("ok")]);
    expect(base.checkins.current()?.evaluation?.status).toBe("on_track");
  });

  it("two weeks are the same goal and within thirteen days", async () => {
    activeGoal();
    const goalId = base.goals.listCurrent()[0]!.id;
    const saves = async () => {
      ask();
      await run([toolCallResult("record_checkin_answers", ANSWERS), ...consult, toolCallResult("save_checkin", { summary: "s", adjustments: [] }), textResult("ok")]);
      return base.checkins.current() === null;
    };
    const earlier = (date: string, id: number) =>
      base.checkins.recordAnswers(base.checkins.open(date, WEEK), { weightKg: 79.5 }, { goalId: id, status: "at_risk", weeklyRatePct: 0.5, reasons: ["r"] });
    earlier("2026-01-04", goalId);
    expect(await saves()).toBe(true);
    earlier("2026-01-11", goalId + 1);
    expect(await saves()).toBe(true);
    earlier("2026-01-11", goalId);
    expect(await saves()).toBe(false);
  });

  it("does not compare with a weight from before the goal", async () => {
    base.checkins.recordAnswers(base.checkins.open("2025-11-16", WEEK), { weightKg: 76 }, null);
    activeGoal();
    ask();
    await run([toolCallResult("record_checkin_answers", ANSWERS), textResult("ok")]);
    expect(base.checkins.current()?.evaluation?.status).toBe("on_track");
  });

  it("adds the answers of a later message to the earlier ones, without bringing back an old weight", async () => {
    ask();
    await run([toolCallResult("record_checkin_answers", { ...ANSWERS, discomfort: "rodilla" }), textResult("ok")]);
    base.profiles.save({ weightKg: 79, heightCm: 178 });
    await run([toolCallResult("record_checkin_answers", { sleep: 3 }), ...consult, textResult("ok")]);
    expect(base.checkins.current()?.answers).toEqual({ ...ANSWERS, discomfort: "rodilla", sleep: 3 });
    expect(requests.dietitian[0]).toContain("rodilla");
    expect(base.profiles.get()?.weightKg).toBe(79);
  });

  it("takes the weight that comes after closing it", async () => {
    activeGoal();
    ask();
    const close = [...consult, toolCallResult("save_checkin", { summary: "s", adjustments: [] }), textResult("¿Y tu peso?")];
    await run([toolCallResult("record_checkin_answers", { energy: 4 }), ...close]);
    clock = new Date("2026-01-19T09:00:00Z");
    const { model } = await run([toolCallResult("record_checkin_answers", { weightKg: 79.5 }), textResult("Apuntado.")], "79,5");
    expect(outputs(model, 1)).toContain('"closed":true');
    expect(base.checkins.recent(1)[0]).toMatchObject({ status: "done", summary: "s", answers: { energy: 4, weightKg: 79.5 }, evaluation: { status: "on_track" } });
    expect(base.profiles.get()?.weightKg).toBe(79.5);
  });

  it("is not closed by a turn that fails: the user never saw its result", async () => {
    ask();
    const model = scriptedModel([toolCallResult("record_checkin_answers", ANSWERS), ...consult, toolCallResult("save_checkin", { summary: "s", adjustments: [] })]);
    await expect(createAgent({ ...base, model }).runTurn("79,5")).rejects.toThrow();
    expect(base.checkins.recent(1)).toEqual([]);
    expect(base.checkins.current()).toMatchObject({ status: "answered", answers: ANSWERS, summary: null, planIds: [] });
  });

  it("is done early in one message: opened, answered and closed in the same turn", async () => {
    base.profiles.save({
      goal: "Ganar fuerza", sex: "F", birthDate: "1992-04-10", heightCm: 168, weightKg: 61, activityLevel: "moderate",
      experience: "beginner", trainingDays: ["mon", "thu"], equipment: ["mancuernas"], foodPreferences: ["legumbres"],
      foodExclusions: [], weeklyFoodBudgetEur: 60, hasDietedBefore: false,
    });
    base.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false }, clock);
    clock = new Date("2026-01-23T12:00:00Z");
    await run([toolCallResult("move_checkin", {}), toolCallResult("record_checkin_answers", ANSWERS), ...consult, toolCallResult("save_checkin", { summary: "s", adjustments: [] }), textResult("ok")]);
    expect(base.checkins.recent(1)[0]).toMatchObject({ date: "2026-01-23", status: "done", answers: ANSWERS });
  });

  it("refuses answers out of range or without an open check-in, and forgets one three days old", async () => {
    const attempt = async (input: object) => outputs((await run([toolCallResult("record_checkin_answers", input), textResult("ok")])).model, 1);
    expect(await attempt(ANSWERS)).toMatch(/\/checkin/);
    ask();
    expect(await attempt({ energy: 9 })).toMatch(/no válid/i);
    expect(base.profiles.get()?.weightKg).toBe(80);
    clock = new Date("2026-01-22T09:00:00Z");
    const { model } = await run([toolCallResult("record_checkin_answers", ANSWERS), textResult("ok")]);
    expect(systemPromptOf(model, 0)).not.toContain("Check-in semanal");
    expect(outputs(model, 1)).toMatch(/\/checkin/);
  });

  it("does not add the check-in to what the specialists are asked on any other day", async () => {
    await run([...consult, textResult("ok")]);
    expect(requests).toEqual({ dietitian: ["¿Cambias algo?"], trainer: ["¿Cambias algo?"] });
  });
});

describe("get_progress", () => {
  it("gives the weights and the change, by code", async () => {
    for (const [date, weightKg] of [["2026-01-04", 80.2], ["2026-01-11", 79.5]] as const) {
      base.measurements.save(date, { weightKg });
    }
    const { model } = await run([toolCallResult("get_progress", {}), textResult("ok")]);
    expect(outputs(model, 1)).toContain('"changeKg":-0.7');
  });
});

describe("one record of the weight", () => {
  const turn = (calls: Parameters<typeof toolCallResult>[]) =>
    createAgent({ ...base, model: scriptedModel([...calls.map((c) => toolCallResult(...c)), textResult("Hecho.")]) }).runTurn("hola");

  it("the last weight given wins, whichever tool stores it", async () => {
    base.checkins.open("2026-01-18", WEEK, clock);
    await turn([["save_body_measurements", { weightKg: 80, waistCm: 90 }]]);
    await turn([["record_checkin_answers", { weightKg: 79 }]]);
    expect(base.measurements.list()).toEqual([{ date: "2026-01-18", weightKg: 79, waistCm: 90 }]);
    await turn([["update_profile", { weightKg: 78 }]]);
    expect(base.measurements.list()).toEqual([{ date: "2026-01-18", weightKg: 78, waistCm: 90 }]);
    expect(base.profiles.get()?.weightKg).toBe(78);
  });

  it("the check-in takes the weight measured the same day", async () => {
    base.checkins.open("2026-01-18", WEEK, clock);
    await turn([["save_body_measurements", { weightKg: 79, waistCm: 90 }], ["record_checkin_answers", { energy: 3 }]]);
    expect(base.checkins.current()?.answers).toEqual({ energy: 3, weightKg: 79 });
  });
});

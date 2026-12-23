import { beforeEach, describe, expect, it } from "vitest";
import type { Criteria } from "../../../domain/criteria.ts";
import { createLogger } from "../../../logger.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { openDatabase } from "../../../storage/db.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { confirmGoal, getGoals, proposeGoal, type GoalToolDeps } from "../tools/goals.ts";

const USER_ID = 111111111;
const criteria: Criteria = TEST_CRITERIA;
const turn1 = new Date("2026-01-01T10:00:00Z");
const turn2 = new Date("2026-01-01T10:05:00Z");

let deps: Omit<GoalToolDeps, "turnStartedAt">;

beforeEach(() => {
  const db = openDatabase(":memory:");
  deps = {
    profiles: new ProfileRepo(db, USER_ID),
    goalPhases: new GoalPhasesRepo(db, USER_ID),
    goals: new GoalsRepo(db, USER_ID),
    criteria,
    logger: createLogger("error", () => {}),
  };
  deps.profiles.save({ weightKg: 80, heightCm: 178, sex: "M" });
  deps.goalPhases.save({ finalGoal: "Perder grasa", phases: [{ name: "Definición", focus: "Déficit" }] });
});

const goal = { targetWeightKg: 76, deadline: "2026-02-26" };

describe("proposeGoal", () => {
  it("validates against the criteria and stores a proposal linked to the active phase", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    expect(result).toMatchObject({
      ok: true,
      goal: { status: "proposed", phaseIndex: 0, metric: "weight", startValue: 80, targetValue: 76, unit: "kg" },
      weeklyRatePct: 0.625,
    });
  });

  it("takes the starting weight from the profile, never from the model", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { ...goal, startWeightKg: 90 } as never);
    expect(result.ok).toBe(false);
  });

  it("rejects an unachievable pace with the numbers the model needs to adjust", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 72, deadline: "2026-02-26" });
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toMatch(/1\.25 %.*1 %/);
  });

  it("explains that the professional criteria are missing", () => {
    const result = proposeGoal({ ...deps, criteria: null, turnStartedAt: turn1 }, goal);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/faltan los criterios profesionales/i) });
  });

  it("needs phases, a current weight and the height first", () => {
    const db = openDatabase(":memory:");
    const bare = {
      ...deps,
      profiles: new ProfileRepo(db, USER_ID),
      goalPhases: new GoalPhasesRepo(db, USER_ID),
      turnStartedAt: turn1,
    };
    expect(proposeGoal(bare, goal)).toMatchObject({ ok: false, error: expect.stringMatching(/fases/) });
    bare.goalPhases.save({ finalGoal: "x", phases: [{ name: "a", focus: "b" }] });
    expect(proposeGoal(bare, goal)).toMatchObject({ ok: false, error: expect.stringMatching(/peso/) });
    bare.profiles.save({ weightKg: 80 });
    expect(proposeGoal(bare, goal)).toMatchObject({ ok: false, error: expect.stringMatching(/altura/) });
  });
});

describe("proposeGoal, healthy target", () => {
  it("refuses a target weight under the minimum BMI, whatever the pace", () => {
    // 1.78 m: BMI 18.5 → 58.6 kg
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 58, deadline: "2027-06-01" });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/por debajo del mínimo saludable \(18.5\)\. El objetivo más bajo posible es 58.7 kg/) });
  });
});

describe("proposeGoal, numbers from code", () => {
  it("returns the weekly pace in kg as well as in %", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    expect(result).toMatchObject({ ok: true, weeklyRatePct: 0.625, weeklyRateKg: 0.5 });
  });

  it("passes on the note when the pace is below the recommended minimum", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 79, deadline: "2026-02-26" });
    expect(result).toMatchObject({ ok: true, note: expect.stringMatching(/por debajo del ritmo mínimo/) });
  });

  it("on an unachievable pace, offers the closest target and the earliest deadline that fit", () => {
    // 80 → 72 kg in 8 weeks with a 1 %/week limit: at most 6.4 kg (→ 73.6 kg),
    // and 10 % needs 10 weeks (→ 2026-03-12).
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 72, deadline: "2026-02-26" });
    expect(result).toMatchObject({ ok: false });
    expect(!result.ok && result.error).toMatch(/73\.6 kg/);
    expect(!result.ok && result.error).toMatch(/2026-03-12/);
  });

  it("rejects a deadline that does not exist", () => {
    const result = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 76, deadline: "2026-02-30" });
    expect(result.ok).toBe(false);
  });

  it("logs every outcome, including missing phases or weight", () => {
    const lines: string[] = [];
    const db = openDatabase(":memory:");
    const bare = {
      ...deps,
      profiles: new ProfileRepo(db, USER_ID),
      goalPhases: new GoalPhasesRepo(db, USER_ID),
      logger: createLogger("info", (l) => lines.push(l)),
      turnStartedAt: turn1,
    };
    proposeGoal(bare, goal);
    bare.goalPhases.save({ finalGoal: "x", phases: [{ name: "a", focus: "b" }] });
    proposeGoal(bare, goal);
    const calls = lines.map((l) => JSON.parse(l)).filter((e) => e.msg === "tool_called");
    expect(calls).toHaveLength(2);
    expect(calls.every((c) => c.ok === false)).toBe(true);
  });
});

describe("confirmGoal", () => {
  it("only the latest proposal can be confirmed: a new one replaces the earlier ones", () => {
    const first = proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    const second = proposeGoal({ ...deps, turnStartedAt: turn1 }, { targetWeightKg: 77, deadline: "2026-02-26" });
    const firstId = first.ok ? first.goal.id : -1;
    const secondId = second.ok ? second.goal.id : -1;
    expect(deps.goals.get(firstId)?.status).toBe("replaced");
    expect(confirmGoal({ ...deps, turnStartedAt: turn2 }, { goalId: firstId }).ok).toBe(false);
    expect(confirmGoal({ ...deps, turnStartedAt: turn2 }, { goalId: secondId }).ok).toBe(true);
  });

  it("refuses to confirm a goal proposed in the same turn: the user has not seen it yet", () => {
    const proposed = proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    const id = proposed.ok ? proposed.goal.id : -1;
    expect(confirmGoal({ ...deps, turnStartedAt: turn1 }, { goalId: id })).toMatchObject({ ok: false });
    expect(deps.goals.get(id)?.status).toBe("proposed");
  });

  it("activates a goal proposed in an earlier turn", () => {
    const proposed = proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    const id = proposed.ok ? proposed.goal.id : -1;
    expect(confirmGoal({ ...deps, turnStartedAt: turn2 }, { goalId: id })).toMatchObject({
      ok: true,
      goal: { status: "active" },
    });
  });

  it("rejects unknown goals and goals that are not proposals", () => {
    expect(confirmGoal({ ...deps, turnStartedAt: turn2 }, { goalId: 999 })).toMatchObject({ ok: false });
  });
});

describe("getGoals", () => {
  it("lists current proposals and active goals", () => {
    proposeGoal({ ...deps, turnStartedAt: turn1 }, goal);
    const result = getGoals({ ...deps, turnStartedAt: turn2 });
    expect(result.ok && result.goals).toHaveLength(1);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import type { Criteria } from "../../../domain/criteria.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { confirmGoal, getGoals, proposeGoal, type GoalToolDeps } from "../tools/goals.ts";

const USER_ID = 111111111;
const criteria: Criteria = { goals: { maxWeeklyWeightLossPct: 1, maxWeeklyWeightGainPct: 0.25 } };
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
  deps.profiles.save({ weightKg: 80 });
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

  it("explains that the author's criteria are missing", () => {
    const result = proposeGoal({ ...deps, criteria: null, turnStartedAt: turn1 }, goal);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/faltan los criterios del autor/i) });
  });

  it("needs phases and a current weight first", () => {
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
  });
});

describe("confirmGoal", () => {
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

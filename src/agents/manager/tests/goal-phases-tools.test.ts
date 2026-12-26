import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { getGoalPhases, setGoalPhases, type GoalPhasesDeps } from "../tools/goal-phases.ts";

const USER_ID = 111111111;
let deps: GoalPhasesDeps;

beforeEach(() => {
  const db = openDatabase(":memory:");
  deps = {
    goalPhases: new GoalPhasesRepo(db, USER_ID),
    goals: new GoalsRepo(db, USER_ID),
    profiles: new ProfileRepo(db, USER_ID),
    logger: createLogger("error", () => {}),
  };
});

const input = {
  finalGoal: "Correr una media maratón sin perder fuerza",
  phases: [
    { name: "Base aeróbica", focus: "Volumen de carrera suave", energy: "maintenance", approxWeeks: 8 },
    { name: "Específico", focus: "Ritmo de carrera", energy: "maintenance" },
  ],
};

describe("goal phases tools", () => {
  it("requires the energy type of every new phase", () => {
    const result = setGoalPhases(deps, { ...input, phases: [{ name: "Base", focus: "Correr" }] });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/phases\.0\.energy/) });
  });

  it("reports that no phases are set yet", () => {
    expect(getGoalPhases(deps)).toEqual({ ok: true, goalPhases: null });
  });

  it("saves the phases with the first one active", () => {
    const result = setGoalPhases(deps, input);
    expect(result).toMatchObject({ ok: true, goalPhases: { activePhase: 0 } });
    expect(deps.goalPhases.get()).toEqual({ ...input, activePhase: 0 });
  });

  it("returns an error and saves nothing for invalid phases", () => {
    const result = setGoalPhases(deps, { ...input, phases: [] });
    expect(result.ok).toBe(false);
    expect(deps.goalPhases.get()).toBeNull();
  });
});

describe("changing the goal", () => {
  const cut = { finalGoal: "Perder grasa", phases: [{ name: "Definición", focus: "Perder grasa", energy: "deficit" }] };
  const bulk = { finalGoal: "Ganar músculo", phases: [{ name: "Volumen", focus: "Ganar músculo", energy: "surplus" }] };
  const weight = { agent: "manager" as const, phaseIndex: 0, metric: "weight", startValue: 70, targetValue: 65, unit: "kg", deadline: "2026-06-01" };

  beforeEach(() => {
    deps.profiles.save({ goal: "Perder grasa en seis meses", weightKg: 70 });
    setGoalPhases(deps, cut);
    deps.goals.activate(deps.goals.propose(weight));
  });

  it("retires the weight of the old goal, so nobody plans the new phase for it", () => {
    deps.goals.propose({ ...weight, targetValue: 64 });
    expect(setGoalPhases(deps, bulk)).toMatchObject({ ok: true, weightGoalRetired: true });
    expect(deps.goals.listCurrent()).toEqual([]);
    expect(deps.profiles.get()?.goal).toBe("Ganar músculo");
  });

  it("retires it too when the active phase becomes another one", () => {
    setGoalPhases(deps, { ...cut, phases: [...cut.phases, ...bulk.phases], activePhase: 1 });
    expect(deps.goals.listCurrent()).toEqual([]);
  });

  it("keeps it, and the goal in the user's words, when only the details of the phases change", () => {
    const result = setGoalPhases(deps, { ...cut, phases: [{ ...cut.phases[0], approxWeeks: 12 }, ...bulk.phases] });
    expect(result).toMatchObject({ ok: true });
    expect(result).not.toHaveProperty("weightGoalRetired");
    expect(deps.goals.listCurrent()).toHaveLength(1);
    expect(deps.profiles.get()?.goal).toBe("Perder grasa en seis meses");
  });
});

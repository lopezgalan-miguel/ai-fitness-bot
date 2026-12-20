import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { getGoalPhases, setGoalPhases, type GoalPhasesDeps } from "../tools/goal-phases.ts";

const USER_ID = 111111111;
let deps: GoalPhasesDeps;

beforeEach(() => {
  deps = {
    goalPhases: new GoalPhasesRepo(openDatabase(":memory:"), USER_ID),
    logger: createLogger("error", () => {}),
  };
});

const input = {
  finalGoal: "Correr una media maratón sin perder fuerza",
  phases: [
    { name: "Base aeróbica", focus: "Volumen de carrera suave", approxWeeks: 8 },
    { name: "Específico", focus: "Ritmo de carrera" },
  ],
};

describe("goal phases tools", () => {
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

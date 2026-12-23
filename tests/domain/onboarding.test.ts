import { describe, expect, it } from "vitest";
import type { Goal } from "../../src/domain/goals.ts";
import type { GoalPhases } from "../../src/domain/goal-phases.ts";
import { onboardingStatus } from "../../src/domain/onboarding.ts";
import type { Profile } from "../../src/domain/profile.ts";

const profile: Profile = {
  goal: "Ganar fuerza",
  sex: "F",
  birthDate: "1992-04-10",
  heightCm: 168,
  weightKg: 61,
  activityLevel: "moderate",
  experience: "beginner",
  trainingDays: ["mon", "thu"],
  equipment: ["mancuernas"],
  foodPreferences: ["legumbres"],
  foodExclusions: [],
  weeklyFoodBudgetEur: 60,
  hasDietedBefore: false,
};
const phases: GoalPhases = {
  finalGoal: "Ganar fuerza",
  phases: [
    { name: "Definición", focus: "Perder grasa", energy: "deficit" },
    { name: "Fuerza", focus: "Ganar fuerza", energy: "maintenance" },
  ],
  activePhase: 1,
};
const goal = (overrides: Partial<Goal>): Goal => ({
  id: 1,
  agent: "manager",
  phaseIndex: 1,
  metric: "peso",
  startValue: 61,
  targetValue: 60,
  unit: "kg",
  deadline: "2026-03-01",
  status: "active",
  proposedAt: "2026-01-01T10:00:00.000Z",
  confirmedAt: "2026-01-01T10:05:00.000Z",
  ...overrides,
});

describe("onboardingStatus", () => {
  it("is complete with the full profile, typed phases and a confirmed goal for the active phase", () => {
    expect(onboardingStatus({ profile, phases, goals: [goal({})], criteriaAvailable: true })).toEqual({ complete: true, missing: [] });
  });

  it("lists everything that is missing, in interview order", () => {
    expect(onboardingStatus({ profile: null, phases: null, goals: [], criteriaAvailable: true }).missing).toEqual([
      expect.stringMatching(/^datos del perfil: goal, sex, .*weeklyFoodBudgetEur, hasDietedBefore$/),
      "fases del objetivo",
      "objetivo SMART confirmado de la fase activa",
    ]);
  });

  it("asks for the energy type of the active phase when it was never agreed", () => {
    const untyped: GoalPhases = { ...phases, phases: [phases.phases[0]!, { name: "Fuerza", focus: "Ganar fuerza" }] };
    expect(onboardingStatus({ profile, phases: untyped, goals: [goal({})], criteriaAvailable: true }).missing).toEqual([
      "tipo de la fase activa (déficit, mantenimiento o superávit)",
    ]);
  });

  it("does not count a proposal, or a goal for another phase, as the confirmed goal", () => {
    for (const goals of [[goal({ status: "proposed" })], [goal({ phaseIndex: 0 })]]) {
      expect(onboardingStatus({ profile, phases, goals, criteriaAvailable: true }).missing).toEqual([
        "objetivo SMART confirmado de la fase activa",
      ]);
    }
  });

  it("says the goal is waiting for the professional criteria when they are missing", () => {
    expect(onboardingStatus({ profile, phases, goals: [], criteriaAvailable: false }).missing).toEqual([
      "objetivo SMART (espera a los criterios profesionales)",
    ]);
  });
});

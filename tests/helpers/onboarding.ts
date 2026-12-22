import type { Profile } from "../../src/domain/profile.ts";
import type { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import type { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import type { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";

/** A fictitious profile with every field the onboarding asks for. */
export const COMPLETE_PROFILE: Profile = {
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

/** Leaves the onboarding over: a complete profile, one typed phase and its confirmed goal. */
export function finishOnboarding(repos: { profiles: ProfileRepo; goalPhases: GoalPhasesRepo; goals: GoalsRepo }, now: Date): void {
  repos.profiles.save(COMPLETE_PROFILE, now);
  repos.goalPhases.save(
    { finalGoal: "Ganar fuerza", phases: [{ name: "Fuerza", focus: "Ganar fuerza", energy: "maintenance" }], activePhase: 0 },
    now,
  );
  const id = repos.goals.propose(
    { agent: "manager", phaseIndex: 0, metric: "peso", startValue: 61, targetValue: 60, unit: "kg", deadline: "2026-04-01" },
    now,
  );
  repos.goals.activate(id, now);
}

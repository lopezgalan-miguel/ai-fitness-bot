import { getProfileTool } from "./get-profile.ts";
import { getGoalPhasesTool, setGoalPhasesTool, type GoalPhasesDeps } from "./goal-phases.ts";
import type { ToolDeps } from "../../shared/types.ts";
import { updateProfileTool } from "./update-profile.ts";
import { goalTools, type GoalToolDeps } from "./goals.ts";
import { planTools, type PlanToolDeps } from "./plans.ts";
import { injuryTools, type InjuryToolDeps } from "./injuries.ts";
import { specialistTools, type SpecialistToolDeps } from "./specialists.ts";
import { mealTools, type MealToolDeps } from "./meals.ts";

export { getProfile } from "./get-profile.ts";
export { updateProfile } from "./update-profile.ts";
export type { ToolDeps, ToolResult } from "../../shared/types.ts";

export type ManagerToolDeps = ToolDeps & GoalPhasesDeps & GoalToolDeps & PlanToolDeps & SpecialistToolDeps & InjuryToolDeps & MealToolDeps;

export function createTools(deps: ManagerToolDeps) {
  return {
    get_profile: getProfileTool(deps),
    update_profile: updateProfileTool(deps),
    get_goal_phases: getGoalPhasesTool(deps),
    set_goal_phases: setGoalPhasesTool(deps),
    ...goalTools(deps),
    ...planTools(deps),
    ...specialistTools(deps),
    ...injuryTools(deps),
    ...mealTools(deps),
  };
}

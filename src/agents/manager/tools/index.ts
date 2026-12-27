import { getProfileTool } from "./get-profile.ts";
import { getGoalPhasesTool, setGoalPhasesTool, type GoalPhasesDeps } from "./goal-phases.ts";
import type { ToolDeps } from "../../shared/types.ts";
import { updateProfileTool } from "./update-profile.ts";
import { MANAGER_KINDS, showProposalTool } from "../../shared/proposals.ts";
import { goalTools, type GoalToolDeps } from "./goals.ts";
import { planTools, type PlanToolDeps } from "./plans.ts";
import { injuryTools, type InjuryToolDeps } from "./injuries.ts";
import { specialistTools, type SpecialistToolDeps } from "./specialists.ts";
import { mealTools, type MealToolDeps } from "./meals.ts";
import { reminderTools, type ReminderToolDeps } from "./reminders.ts";
import { moveCheckinTool, type MoveCheckinDeps } from "./move-checkin.ts";
import { emailTools, type EmailToolDeps } from "./email.ts";
import { reportTools, type ReportToolDeps } from "./reports.ts";
import { localIsoDate } from "../../../domain/dates.ts";
import { dateProfileChange } from "../../../progress/record.ts";
import { bodyTools, type BodyToolDeps } from "./body.ts";
import { createCheckinTurn, type CheckinToolDeps } from "./checkin.ts";

export { getProfile } from "./get-profile.ts";
export { updateProfile } from "./update-profile.ts";
export type { ToolDeps, ToolResult } from "../../shared/types.ts";

export type ManagerToolDeps = ToolDeps & GoalPhasesDeps & GoalToolDeps & PlanToolDeps & SpecialistToolDeps & InjuryToolDeps & MealToolDeps &
  ReminderToolDeps &
  CheckinToolDeps &
  BodyToolDeps &
  ReportToolDeps &
  EmailToolDeps &
  MoveCheckinDeps;

export function createTools(turnDeps: ManagerToolDeps) {
  const checkin = createCheckinTurn(turnDeps);
  const deps: ManagerToolDeps = {
    ...turnDeps,
    dietitian: checkin.consulting("dietitian", turnDeps.dietitian),
    trainer: checkin.consulting("trainer", turnDeps.trainer),
  };
  return {
    get_profile: getProfileTool(deps),
    update_profile: updateProfileTool(deps, (given) =>
      dateProfileChange(deps, given, { today: localIsoDate(deps.turnStartedAt, deps.timezone), now: deps.turnStartedAt }),
    ),
    get_goal_phases: getGoalPhasesTool(deps),
    set_goal_phases: setGoalPhasesTool(deps),
    ...goalTools(deps),
    ...planTools(deps),
    show_proposal: showProposalTool(deps.proposals, MANAGER_KINDS),
    ...specialistTools(deps),
    ...injuryTools(deps),
    ...mealTools(deps),
    ...reminderTools(deps),
    move_checkin: moveCheckinTool(deps),
    ...checkin.tools,
    ...bodyTools(deps),
    ...reportTools(deps),
    ...emailTools(deps),
  };
}

import { profileInput } from "../tools/update-profile.ts";
import { profileSchema } from "../../../domain/profile.ts";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { createTools, getProfile, updateProfile, type ToolDeps } from "../tools/index.ts";
import { idleTrainingTeam } from "../../../../tests/helpers/team.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

let deps: ToolDeps;
let lines: string[];

beforeEach(() => {
  lines = [];
  deps = {
    profiles: new ProfileRepo(openDatabase(":memory:"), USER_ID),
    logger: createLogger("debug", (line) => lines.push(line)),
  };
});

describe("getProfile", () => {
  it("reports a missing profile and every field still to ask", () => {
    const result = getProfile(deps);
    expect(result).toMatchObject({ ok: true, profile: null });
    expect(result.ok && result.missing).toContain("goal");
  });
});

describe("updateProfile", () => {
  it("saves a partial profile and reports what is still missing", () => {
    const result = updateProfile(deps, { goal: "Ganar fuerza", heightCm: 178 });
    expect(result).toMatchObject({ ok: true, profile: { goal: "Ganar fuerza", heightCm: 178 } });
    expect(result.ok && result.missing).not.toContain("goal");
    expect(deps.profiles.get()).toEqual({ goal: "Ganar fuerza", heightCm: 178 });
  });

  it("merges with the saved profile", () => {
    updateProfile(deps, { goal: "Ganar fuerza" });
    updateProfile(deps, { weightKg: 80 });
    expect(deps.profiles.get()).toEqual({ goal: "Ganar fuerza", weightKg: 80 });
  });

  it("returns an error the model can act on and saves nothing for impossible values", () => {
    const result = updateProfile(deps, { heightCm: 0, birthDate: "2999-01-01" } as never);
    expect(result.ok).toBe(false);
    expect(!result.ok && result.error).toMatch(/heightCm/);
    expect(!result.ok && result.error).toMatch(/birthDate/);
    expect(deps.profiles.get()).toBeNull();
  });

  it("returns an error instead of throwing when storage fails", () => {
    deps.profiles.save = () => {
      throw new Error("disk I/O error");
    };
    expect(updateProfile(deps, { goal: "x" })).toEqual({
      ok: false,
      error: "No se pudo guardar el perfil.",
    });
    expect(lines.join("")).toContain("tool_failed");
  });

  it("logs the call with the changed field names but not their values", () => {
    updateProfile(deps, { goal: "texto-privado" });
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "tool_called");
    expect(entry).toMatchObject({ tool: "update_profile", ok: true, fields: ["goal"] });
    expect(lines.join("")).not.toContain("texto-privado");
  });
});

describe("createTools", () => {
  it("exposes the manager's tools with input schemas", () => {
    const db = openDatabase(":memory:");
    const tools = createTools({
      ...deps,
      goalPhases: new GoalPhasesRepo(db, USER_ID),
      goals: new GoalsRepo(db, USER_ID),
      plans: new PlansRepo(db, USER_ID),
      ...idleTrainingTeam(db, USER_ID),
      dietitian: { ask: async () => ({ reply: "", draftPlanId: null }) },
      criteria: null,
      timezone: "Europe/Madrid",
      now: () => new Date(),
      turnStartedAt: new Date(),
    });
    expect(Object.keys(tools).sort()).toEqual([
      "activate_plan",
      "ask_dietitian",
      "ask_physio",
      "ask_trainer",
      "confirm_goal",
      "confirm_injury_restrictions",
      "confirm_meal",
      "delete_meal",
      "delete_reminder",
      "get_goal_phases",
      "get_goals",
      "get_profile",
      "get_progress",
      "get_recent_checkins",
      "list_reminders",
      "mark_day",
      "move_checkin",
      "pause_body_report",
      "propose_goal",
      "record_checkin_answers",
      "save_body_measurements",
      "save_checkin",
      "send_body_report",
      "send_email",
      "send_report",
      "set_goal_phases",
      "set_quiet_hours",
      "set_reminder",
      "show_proposal",
      "update_profile",
    ]);
    expect(tools.update_profile.inputSchema).toBeDefined();
  });
});

describe("update_profile input", () => {
  it("offers the model every profile field, so none can be left out of the chat", () => {
    expect(Object.keys(profileInput.shape).sort()).toEqual(Object.keys(profileSchema.shape).sort());
  });
});

import { describe, expect, it } from "vitest";
import { createAgent } from "../../src/agents/manager/agent.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { createLogger } from "../../src/logger.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { GoalPhasesRepo } from "../../src/storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../src/storage/repos/goals-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { compact, pdfText } from "../helpers/pdf-text.ts";
import { idleTrainingChannel, idleTrainingTeam, pdfService } from "../helpers/team.ts";

describe("body report, end to end", () => {
  it("the user gives the measurements and gets the PDF; the second time, with the evolution", async () => {
    const db = openDatabase(":memory:");
    let clock = new Date("2026-01-15T12:00:00Z");
    const now = () => clock;
    const profiles = new ProfileRepo(db, 1);
    profiles.save({
      goal: "Perder grasa", sex: "M", birthDate: "1990-06-15", heightCm: 178, weightKg: 80, activityLevel: "moderate", experience: "beginner",
      trainingDays: ["mon"], equipment: [], foodPreferences: [], foodExclusions: [], weeklyFoodBudgetEur: 60, hasDietedBefore: false,
    });
    const channel = { ...idleTrainingChannel(db, 1), pdfs: pdfService(db, 1, { now }) };
    channel.settings.set("disclaimer_shown", "x");
    const logger = createLogger("error", () => {});
    const model = scriptedModel([
      toolCallResult("save_body_measurements", { waistCm: 90, hipCm: 100 }), textResult("Guardado."),
      toolCallResult("save_body_measurements", { waistCm: 88, weightKg: 79 }), textResult("Dos centímetros menos."),
    ]);
    const agent = createAgent({
      ...idleTrainingTeam(db, 1), model, profiles, goals: new GoalsRepo(db, 1), goalPhases: new GoalPhasesRepo(db, 1), messages: channel.messages,
      plans: channel.plans, dietitian: { ask: async () => ({ reply: "", draftPlanId: null }) }, criteria: null,
      knowledge: { persona: "P", prompt: "M", criteria: null }, logger, maxSteps: 4, historyMaxMessages: 30, timezone: "Europe/Madrid", now,
    });
    const handler = createCoachHandler({ ...channel, agent, profiles, formUrl: null, now, logger });
    const say = async (text: string) => (await handler({ userId: 1, chatId: 1, text, receivedAt: clock })) as { documents: { name: string; content: Uint8Array }[] };

    const first = compact(pdfText((await say("cintura 90, cadera 100")).documents[0]!.content));
    expect(first).toContain(compact("28,1 %"));
    expect(first).not.toContain(compact("Evolución"));

    clock = new Date("2026-02-15T12:00:00Z");
    const [document] = (await say("cintura 88 y peso 79")).documents;
    expect(document!.name).toBe("informe-corporal-2026-02-15.pdf");
    expect(compact(pdfText(document!.content))).toContain(compact("-2 cm"));
  });
});

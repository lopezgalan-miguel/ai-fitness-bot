// Phase 4 acceptance (SPEC «Fases de implementación»): activating a plan sends its PDF through Telegram,
// and the content of the PDF matches the stored plan. The whole flow goes through Telegram with the
// models simulated; the PDF is read back from the upload.
import { describe, expect, it } from "vitest";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture, weekOf } from "../../src/agents/dietitian/tests/fixtures.ts";
import { createAgent, loadManagerKnowledge } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler } from "../../src/coach.ts";
import type { DietPlan } from "../../src/domain/diet.ts";
import { DocumentsRepo } from "../../src/storage/repos/documents-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN, type ApiCall } from "../helpers/fake-telegram.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { compact, pdfText } from "../helpers/pdf-text.ts";
import { idleTrainingChannel, idleTrainingTeam, pdfService } from "../helpers/team.ts";
import { ROUTINE, routineStoredPlan } from "../pdf/fixtures.ts";

const USER_ID = 111111111;

/** The PDF inside a multipart upload, and its file name. */
function uploadedPdf(call: ApiCall): { name: string; text: string } {
  const raw = Buffer.from(call.raw!);
  const body = raw.toString("latin1");
  const pdf = raw.subarray(body.indexOf("%PDF-"), body.lastIndexOf("%%EOF") + 5);
  return { name: /filename=([^\r\n;]+)/.exec(body)?.[1] ?? "", text: compact(pdfText(pdf)) };
}

describe("PDF through Telegram", () => {
  it("activating the diet sends its PDF after the reply; the PDF says what the stored plan says, and /pdf sends it again", async () => {
    const { db, deps } = dietFixture();
    let clock = new Date("2026-01-15T10:00:00Z");
    const now = () => clock;
    const dietitianModel = scriptedModel([
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "Primera dieta" }),
      textResult("Borrador: 2162 kcal al día."),
    ]);
    const dietitian = createDietitian({ ...deps, now, model: dietitianModel, knowledge: { persona: "P", prompt: "D", criteria: null }, maxSteps: 6 });
    const managerModel = scriptedModel([
      toolCallResult("ask_dietitian", { request: "Dieta semanal" }),
      textResult("Tu dieta: 2162 kcal al día. ¿La activo?"),
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("Dieta activada. Te envío el PDF."),
    ]);
    const agent = createAgent({
      model: managerModel,
      profiles: deps.profiles,
      messages: new MessageRepo(db, USER_ID),
      goalPhases: deps.goalPhases,
      goals: deps.goals,
      plans: deps.plans,
      ...idleTrainingTeam(db, USER_ID),
      dietitian,
      criteria: TEST_CRITERIA,
      knowledge: loadManagerKnowledge(new URL("../../knowledge", import.meta.url).pathname),
      logger: deps.logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
      now,
    });
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: deps.logger, botConfig: telegram.botConfig });
    const settings = new SettingsRepo(db, USER_ID);
    settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    const pdfs = pdfService(db, USER_ID, { foods: deps.foods, prices: deps.prices, now });
    channel.install(createCoachHandler({ ...idleTrainingChannel(db, USER_ID), pdfs, agent, settings, profiles: deps.profiles, formUrl: null, logger: deps.logger }));
    const methods = () => telegram.calls.map((c) => c.method).filter((m) => m === "sendMessage" || m === "sendDocument");

    await channel.bot.handleUpdate(messageUpdate({ text: "Hazme la dieta" }));
    // A draft is not active: no PDF yet.
    expect(methods()).toEqual(["sendMessage"]);

    clock = new Date("2026-01-15T10:05:00Z");
    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, actívala" }));
    expect(methods()).toEqual(["sendMessage", "sendMessage", "sendDocument"]);
    const { name, text } = uploadedPdf(telegram.calls.find((c) => c.method === "sendDocument")!);
    expect(name).toBe("dieta-v1.pdf");

    // What the PDF says is what the stored plan says: its foods and grams, its totals, its shopping list.
    const stored = deps.plans.getActive("diet")!;
    const plan = (stored.content as { plan: DietPlan }).plan;
    expect(plan.days[0]!.meals[0]!.items[0]).toEqual({ food: "own:1", grams: 1000 });
    for (const phrase of [
      "Dieta, versión 1. Generado el 15 de enero de 2026 a las 11:05",
      "Mezcla de prueba1000 g2162", // 1000 g a day of the test mix: 2162 kcal
      "Objetivo2162122", // the stored targets: 2162 kcal, 122 g of protein
      "Lista de la compra",
      "Mezcla de prueba7000 g", // the week's grams
      "Coste aproximado de la semana: 14 € (presupuesto: 60 €).",
    ]) {
      expect(text).toContain(compact(phrase));
    }
    const documents = new DocumentsRepo(db, USER_ID);
    expect(documents.list()).toEqual([expect.objectContaining({ type: "diet", planId: 1, planVersion: 1, fileName: "dieta-v1.pdf", trigger: "activation" })]);

    // /pdf sends it again, by code: the manager's model is not called.
    const calls = managerModel.doGenerateCalls.length;
    await channel.bot.handleUpdate(messageUpdate({ text: "/pdf" }));
    expect(managerModel.doGenerateCalls.length).toBe(calls);
    expect(methods().slice(3)).toEqual(["sendMessage", "sendDocument"]);
    expect(telegram.sent().at(-1)?.payload.text).toBe("🧭 Manager\nAquí tienes el PDF de tu dieta (versión 1).");
    expect(documents.list().map((d) => d.trigger)).toEqual(["command", "activation"]);
  });

  it("activating a routine sends its PDF, with the physio's caution marked", async () => {
    const { db, deps } = dietFixture();
    let clock = new Date("2026-01-15T10:00:00Z");
    const now = () => clock;
    const draft = routineStoredPlan();
    deps.plans.saveDraft("training", draft.content, "Rutina nueva", clock);
    clock = new Date("2026-01-15T10:05:00Z");
    const managerModel = scriptedModel([toolCallResult("activate_plan", { planId: 1 }), textResult("Rutina activada.")]);
    const agent = createAgent({
      model: managerModel,
      profiles: deps.profiles,
      messages: new MessageRepo(db, USER_ID),
      goalPhases: deps.goalPhases,
      goals: deps.goals,
      plans: deps.plans,
      ...idleTrainingTeam(db, USER_ID),
      dietitian: { ask: async () => ({ reply: "", draftPlanId: null }) },
      criteria: TEST_CRITERIA,
      knowledge: { persona: "P", prompt: "M", criteria: null },
      logger: deps.logger,
      maxSteps: 8,
      historyMaxMessages: 30,
      timezone: "Europe/Madrid",
      now,
    });
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: deps.logger, botConfig: telegram.botConfig });
    new SettingsRepo(db, USER_ID).set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
    channel.install(
      createCoachHandler({
        ...idleTrainingChannel(db, USER_ID),
        pdfs: pdfService(db, USER_ID, { now }),
        agent,
        settings: new SettingsRepo(db, USER_ID),
        profiles: deps.profiles,
        formUrl: null,
        logger: deps.logger,
      }),
    );

    await channel.bot.handleUpdate(messageUpdate({ text: "Sí, actívala" }));
    const { name, text } = uploadedPdf(telegram.calls.find((c) => c.method === "sendDocument")!);
    expect(name).toBe("rutina-v1.pdf");
    const [torso] = ROUTINE.days;
    for (const phrase of ["Rutina, versión 1", `${torso!.name}`, "Lunes · 2 ejercicios", "Press banca", "4 × 6–8", "*Press militar", "Cuidado: Rango corto, sin bloquear arriba", "8 semanas"]) {
      expect(text).toContain(compact(phrase));
    }
  });
});

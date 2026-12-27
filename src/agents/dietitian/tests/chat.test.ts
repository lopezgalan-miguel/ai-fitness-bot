import { describe, expect, it } from "vitest";
import type { MockLanguageModelV4 } from "ai/test";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { specialistChatDeps } from "../../../../tests/helpers/specialist-chat.ts";
import { BODY_PAUSE_SETTING } from "../../../progress/record.ts";
import type { WebSearchSource } from "../../../web/search.ts";
import { PROFESSIONAL_ADVICE } from "../../physio/agent.ts";
import { createDietitianChat } from "../chat.ts";
import { dietFixture, mixRef, USER_ID, weekOf } from "./fixtures.ts";

function setup(model: MockLanguageModelV4, extra: { maxSteps?: number; webSearch?: WebSearchSource } = {}) {
  const { db, deps: tools } = dietFixture();
  let clock = tools.now();
  const deps = { ...tools, ...specialistChatDeps("dietitian", db, USER_ID, { model, logger: tools.logger, now: () => clock }), ...extra };
  const agent = createDietitianChat(deps);
  const say = async (text: string, stored?: string) => {
    clock = new Date(clock.getTime() + 300_000);
    deps.proposals.begin("dietitian", clock);
    const reply = await agent.runTurn(text, stored === undefined ? undefined : { stored });
    deps.proposals.seal()?.();
    return reply;
  };
  return { deps, say };
}
const logMeal = toolCallResult("log_meal", { description: "Mezcla", mealType: "lunch", items: [{ food: mixRef, grams: 200 }], origin: "text", confidence: "high" });

describe("the dietitian's chat", () => {
  it("has its own tools and only what the spec shares", async () => {
    const model = scriptedModel([textResult("Hola.")]);
    await setup(model).say("hola");
    const names = (model.doGenerateCalls[0]?.tools ?? []).map((t) => t.name);
    for (const name of ["save_plan", "log_meal", "confirm_meal", "delete_meal", "activate_plan", "ask_physio", "confirm_injury_restrictions", "update_profile", "mark_day", "pause_body_report"]) {
      expect(names).toContain(name);
    }
    for (const name of ["ask_dietitian", "ask_trainer", "log_workout", "log_activity", "save_goal_phases", "save_body_measurements"]) expect(names).not.toContain(name);
    expect(JSON.stringify(model.doGenerateCalls[0]?.tools)).not.toContain("noTraining");
    expect(systemPromptOf(model, 0)).toContain("Sin rutina activa.");
  });

  it("logs a meal and confirms it with a later yes", async () => {
    const { deps, say } = setup(scriptedModel([logMeal, textResult("¿La apunto?"), toolCallResult("confirm_meal", { mealId: 1 }), textResult("Apuntada.")]));
    await say("he comido 200 g de mezcla");
    expect(deps.meals.listPending()).toHaveLength(1);
    await say("sí");
    expect(deps.meals.listPending()).toEqual([]);
  });

  it("a turn that ends without a text shows nothing to confirm", async () => {
    const { deps, say } = setup(scriptedModel([logMeal, toolCallResult("confirm_meal", { mealId: 1 })]), { maxSteps: 1 });
    await say("he comido 200 g de mezcla");
    await say("sí");
    expect(deps.meals.listPending()).toHaveLength(1);
  });

  it("an injury told here always sends to a professional", async () => {
    const { say } = setup(scriptedModel([toolCallResult("ask_physio", { request: "Le duele la rodilla" }), textResult("Para un poco.")]));
    expect((await say("me duele la rodilla")).text).toContain(PROFESSIONAL_ADVICE);
  });

  it("after searching the web, a figure the user gave in an earlier message is still the user's", async () => {
    const webSearch: WebSearchSource = { search: async () => ({ ok: true, results: [{ title: "Pan", snippet: "Pan 3 €", url: "https://example.com/pan" }] }) };
    const pan = { name: "Mi pan", origin: "user", per100g: { kcal: 251, proteinG: 9, carbsG: 47, fatG: 3 } };
    const model = scriptedModel([textResult("¿Lo guardo?"), toolCallResult("search_web", { query: "precio pan" }), toolCallResult("add_food", pan), textResult("Guardado.")]);
    const { deps, say } = setup(model, { webSearch });
    await say("mi pan: 251 kcal, 9 P, 47 H, 3 G");
    await say("sí, guárdalo y mira el precio");
    expect(deps.foods.findOwn("mi pan")).toHaveLength(1);
  });

  it("creates a diet and activates it with a later yes", async () => {
    const { deps, say } = setup(
      scriptedModel([toolCallResult("save_plan", { plan: weekOf(1000), reason: "Primera dieta" }), textResult("¿La activo?"), toolCallResult("activate_plan", { planId: 1 }), textResult("Activa.")]),
    );
    await say("hazme una dieta");
    expect(deps.plans.getLatestDraft("diet")?.id).toBe(1);
    expect((await say("sí")).activatedPlanIds).toEqual([1]);
  });

  it("a photo stays in the history as a photo, not as the estimate the model read", async () => {
    const { deps, say } = setup(scriptedModel([textResult("Eso parece arroz.")]));
    await say("Estimación del modelo de visión: arroz", "[Foto de una comida]");
    expect(deps.messages.unsummarized()[0]?.message.content).toBe("[Foto de una comida]");
  });

  it("can pause the body report, never resume it", async () => {
    const { deps, say } = setup(scriptedModel([toolCallResult("pause_body_report", { paused: false }), textResult("Vamos con calma.")]));
    await say("llevo días vomitando después de comer");
    expect(deps.settings.get(BODY_PAUSE_SETTING)).not.toBeNull();
  });

  it("a diet out of the healthy ranges is gone before anyone reads it as the active one", async () => {
    const model = scriptedModel([textResult("La he retirado.")]);
    const { deps, say } = setup(model);
    const { id } = deps.plans.saveDraft("diet", { plan: weekOf(300), targets: { targetKcal: 600, proteinG: 40, carbsG: 80, fatG: 12 }, phase: "Recomposición", energy: "deficit", requirements: { bmr: 1400, tdee: 2162 } }, "Antigua", deps.now());
    deps.plans.activate(id);
    await say("hola");
    expect(deps.plans.getActive("diet")).toBeNull();
    expect(systemPromptOf(model, 0)).toContain("Aviso de seguridad");
    expect(systemPromptOf(model, 0)).toContain("Sin dieta activa.");
  });

  it("a failed turn leaves no pending meal", async () => {
    const { deps, say } = setup(scriptedModel([logMeal]));
    await expect(say("he comido")).rejects.toThrow();
    expect(deps.meals.listPending()).toEqual([]);
  });
});

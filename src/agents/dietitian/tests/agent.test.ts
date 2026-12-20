import { describe, expect, it } from "vitest";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { createDietitian, loadDietitianKnowledge } from "../agent.ts";
import { dietFixture, weekOf } from "./fixtures.ts";

const knowledge = { persona: "PERSONA", role: "ROL-DIETISTA", prompt: "PROMPT-DIETISTA", criteria: "CRITERIOS-NUTRICION" };

describe("dietitian agent", () => {
  it("answers a request with its tools and reports the draft it saved, from code", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([
      toolCallResult("calculate_requirements", {}),
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "Primera dieta" }),
      textResult("Borrador listo: 2162 kcal al día, 14 € a la semana."),
    ]);
    const dietitian = createDietitian({ ...deps, model, knowledge, maxSteps: 10 });
    const answer = await dietitian.ask("Prepara la dieta de la fase activa");
    expect(answer).toEqual({ reply: "Borrador listo: 2162 kcal al día, 14 € a la semana.", draftPlanId: 1 });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("Prepara la dieta de la fase activa");
  });

  it("works from its own context, not the conversation: persona, role, prompt, criteria, profile and phase", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([textResult("ok")]);
    await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const system = systemPromptOf(model, 0);
    for (const part of ["PERSONA", "ROL-DIETISTA", "PROMPT-DIETISTA", "CRITERIOS-NUTRICION", "Recomposición", "mantenimiento", "\"weightKg\": 61"]) {
      expect(system).toContain(part);
    }
    expect(system).toMatch(/Sin dieta activa/);
    expect(model.doGenerateCalls[0]?.prompt.filter((m) => m.role !== "system")).toHaveLength(1);
  });

  it("reports no draft when it did not save one", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([toolCallResult("save_plan", { plan: weekOf(900), reason: "x" }), textResult("No cuadra.")]);
    expect(await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("dieta")).toEqual({
      reply: "No cuadra.",
      draftPlanId: null,
    });
  });

  it("archives the draft it saved when it fails before answering: nobody has seen it", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([toolCallResult("save_plan", { plan: weekOf(1000), reason: "x" })]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("dieta")).rejects.toThrow();
    expect(deps.plans.get(1)?.status).toBe("archived");
    expect(deps.plans.getLatestDraft("diet")).toBeNull();
  });

  it("loads its knowledge from knowledge/ and its own prompt.md", () => {
    const dir = new URL("../../../../knowledge", import.meta.url).pathname;
    const loaded = loadDietitianKnowledge(dir);
    expect(loaded.role).toMatch(/dietista/i);
    expect(loaded.prompt).toMatch(/save_plan/);
  });
});

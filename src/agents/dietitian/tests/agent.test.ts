import { describe, expect, it } from "vitest";
import { scriptedModel, systemMessagesOf, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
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

  it("sends its fixed instructions (persona, role, prompt, criteria) marked for the prompt cache", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([textResult("ok")]);
    await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const [fixed, perTurn] = systemMessagesOf(model, 0);
    expect(fixed?.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    for (const part of ["PERSONA", "ROL-DIETISTA", "PROMPT-DIETISTA", "CRITERIOS-NUTRICION"]) expect(fixed?.content).toContain(part);
    expect(perTurn?.content).toContain("\"weightKg\": 61");
  });

  it("logs the tokens read from and written to the prompt cache", async () => {
    const { deps, lines } = dietFixture();
    const model = scriptedModel([textResult("ok", { input: 4000, output: 20, cacheRead: 0, cacheWrite: 3500 })]);
    await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "specialist_completed");
    expect(entry).toMatchObject({ inputTokens: 4000, cacheReadTokens: 0, cacheWriteTokens: 3500 });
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

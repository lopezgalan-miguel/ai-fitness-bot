import type { WebSearchSource } from "../../../web/search.ts";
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

  it("sees the confirmed goal with its deadline and the weekly pace it needs, worked out by code", async () => {
    const { deps } = dietFixture();
    const model = scriptedModel([textResult("ok")]);
    await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    // 61 → 60 kg from 2026-01-15 to 2026-04-01: 1.64 % over 10.86 weeks = 0.15 %/week
    expect(systemPromptOf(model, 0)).toMatch(/de 61 a 60 kg antes del 2026-04-01: ritmo necesario 0.15 % del peso por semana/);
  });

  it("sees the values and the reason of the active diet, to keep revisions consistent", async () => {
    const { deps } = dietFixture();
    deps.plans.activate(
      deps.plans.saveDraft("diet", {
        targets: { targetKcal: 2162 },
        phase: "Recomposición",
        energy: "maintenance",
        settings: { energyPct: null, proteinGPerKg: 2.2, fatPctOfCalories: 30 },
        settingsReason: "Le cuesta comer poca grasa",
      }, "Primera").id,
    );
    const model = scriptedModel([textResult("ok")]);
    await createDietitian({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    expect(systemPromptOf(model, 0)).toContain("Valores: proteína 2.2 g/kg, grasa 30 % de las calorías. Por qué: Le cuesta comer poca grasa.");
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
    // USDA names arrive translated: the dietitian names foods in Spanish and keeps the English one for citing.
    expect(loaded.prompt).toMatch(/`name`[^\n]*español/);
    expect(loaded.prompt).toMatch(/`sourceName`[^\n]*citar la fuente/);
  });
});

const webSource = (url = "https://ejemplo.es/a") => {
  const queries: string[] = [];
  const source: WebSearchSource = {
    async search(query) {
      queries.push(query);
      return { ok: true, results: [{ title: "Página", snippet: "Texto", url }] };
    },
  };
  return { source, queries };
};
const toolNames = (model: ReturnType<typeof scriptedModel>) => (model.doGenerateCalls[0]?.tools ?? []).map((t) => t.name);

describe("dietitian web search", () => {
  it("has search_web only with a source", async () => {
    const { deps } = dietFixture();
    const without = scriptedModel([textResult("ok")]);
    await createDietitian({ ...deps, model: without, knowledge, maxSteps: 10 }).ask("hola");
    expect(toolNames(without)).not.toContain("search_web");
    const withSource = scriptedModel([textResult("ok")]);
    const answer = await createDietitian({ ...deps, webSearch: webSource().source, model: withSource, knowledge, maxSteps: 10 }).ask("hola");
    expect(toolNames(withSource)).toContain("search_web");
    expect(answer.webSources).toBeUndefined();
  });

  it("searches at most three times per request and cites what it consulted", async () => {
    const { deps } = dietFixture();
    const { source, queries } = webSource();
    const model = scriptedModel([..."abcd"].map((query) => toolCallResult("search_web", { query })).concat(textResult("Sí, se puede.")));
    const answer = await createDietitian({ ...deps, webSearch: source, model, knowledge, maxSteps: 10 }).ask("¿Se puede?");
    expect(queries).toEqual(["a", "b", "c"]);
    expect(answer.reply).toBe("Sí, se puede.\n\nResultados consultados:\nhttps://ejemplo.es/a");
    expect(answer.webSources).toEqual({ kind: "consulted", urls: ["https://ejemplo.es/a"] });
  });
});

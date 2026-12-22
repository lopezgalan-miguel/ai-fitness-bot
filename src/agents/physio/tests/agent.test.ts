import type { WebSearchSource } from "../../../web/search.ts";
import { describe, expect, it } from "vitest";
import { scriptedModel, systemMessagesOf, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { createPhysio, loadPhysioKnowledge, PROFESSIONAL_ADVICE } from "../agent.ts";
import { physioFixture, routine } from "./fixtures.ts";

const knowledge = { persona: "PERSONA", role: "ROL-FISIOTERAPEUTA", prompt: "PROMPT-FISIOTERAPEUTA", criteria: "CRITERIOS-FISIOTERAPIA" };

const knee = {
  zone: "Rodilla izquierda",
  description: "Molestia al bajar escaleras",
  diagnosed: false,
  restrictions: { avoidPatterns: ["impact" as const], avoidMuscleGroups: [] },
};

describe("physio agent", () => {
  it("records the injury and reports its id from code", async () => {
    const { deps, lines } = physioFixture();
    const model = scriptedModel([
      toolCallResult("record_injury", knee),
      textResult("Registrada la molestia de rodilla. Que la valore un profesional sanitario cuanto antes."),
    ]);
    const answer = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("Me duele la rodilla al bajar escaleras");
    expect(answer).toEqual({
      reply: "Registrada la molestia de rodilla. Que la valore un profesional sanitario cuanto antes.",
      injuryIds: [1],
    });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("Me duele la rodilla al bajar escaleras");
    expect(deps.injuries.get(1)).toMatchObject({ zone: "Rodilla izquierda", restrictionsConfirmed: false });
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "specialist_completed");
    expect(entry).toMatchObject({ agent: "physio", tools: ["record_injury"] });
  });

  it("reports the injuries it changed, once each, and none when it only reads", async () => {
    const { deps } = physioFixture();
    deps.injuries.record(knee, deps.now());
    const model = scriptedModel([
      toolCallResult("update_injury", { injuryId: 1, description: "Ya solo molesta al correr" }),
      toolCallResult("update_injury", { injuryId: 1, resolved: true }),
      textResult("Marcada como resuelta. Si vuelve, que la valore un profesional."),
    ]);
    expect(await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("Ya estoy recuperado")).toMatchObject({ injuryIds: [1] });
    const reading = scriptedModel([toolCallResult("list_injuries", {}), textResult("Una lesión activa. Consulta a un profesional.")]);
    expect(await createPhysio({ ...deps, model: reading, knowledge, maxSteps: 10 }).ask("¿Qué lesiones tengo?")).toMatchObject({
      injuryIds: [],
    });
  });

  it("adds the professional advice when the answer lacks it", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("Registrada la molestia.")]);
    const answer = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("Me duele la rodilla");
    expect(answer.reply).toBe(`Registrada la molestia.\n\n${PROFESSIONAL_ADVICE}`);
  });

  it("does not repeat the advice when the answer already recommends a professional, in any case", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("Registrada. Que lo valore un PROFESIONAL sanitario, cuanto antes.")]);
    const answer = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("Me duele la rodilla");
    expect(answer.reply).toBe("Registrada. Que lo valore un PROFESIONAL sanitario, cuanto antes.");
  });

  it("the advice itself recommends a professional", () => {
    expect(PROFESSIONAL_ADVICE).toMatch(/profesional/i);
  });

  it("still gives the advice when the model reaches no answer", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("")]);
    const answer = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    expect(answer.reply).toMatch(/profesional/i);
    expect(answer.injuryIds).toEqual([]);
  });

  it("works from its own context: persona, role, prompt, criteria, profile, injuries and the active routine", async () => {
    const { deps } = physioFixture({ routine: true });
    deps.injuries.record(
      {
        zone: "Hombro derecho",
        description: "Molestia al empujar",
        diagnosed: true,
        diagnosis: "Tendinopatía",
        restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: [], notes: "Sin dolor" },
      },
      deps.now(),
    );
    const old = deps.injuries.record({ ...knee, zone: "Tobillo derecho" }, deps.now());
    deps.injuries.resolve(old, "2025-12-01", deps.now());
    const ancient = deps.injuries.record({ ...knee, zone: "Muñeca izquierda" }, deps.now());
    deps.injuries.resolve(ancient, "2025-06-01", deps.now());
    const model = scriptedModel([textResult("ok, profesional")]);
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const system = systemPromptOf(model, 0);
    for (const part of [
      "PERSONA",
      "ROL-FISIOTERAPEUTA",
      "PROMPT-FISIOTERAPEUTA",
      "CRITERIOS-FISIOTERAPIA",
      "\"weightKg\": 58",
      "Hombro derecho (id 1)",
      "diagnóstico: Tendinopatía",
      "evitar: brazos por encima de la cabeza. Matices: Sin dolor",
      "pendientes de confirmar",
      "Tobillo derecho (id 2): resuelta el 2025-12-01",
      "Rutina activa: versión 1",
      "Torso (lunes): Press banca, Press militar, Remo con barra",
      "Pierna (jueves): Sentadilla",
    ]) {
      expect(system).toContain(part);
    }
    expect(system).not.toContain("Muñeca izquierda");
    expect(model.doGenerateCalls[0]?.prompt.filter((m) => m.role !== "system")).toHaveLength(1);
  });

  it("shows the exercises of the active routine with a caution with their asterisk", async () => {
    const { deps } = physioFixture();
    const plan = routine();
    plan.days[0]!.exercises[1]!.caution = "Rango sin dolor";
    deps.plans.activate(deps.plans.saveDraft("training", { plan, phase: "Mantenimiento", generic: false, weeklySets: {}, lowVolume: [] }, "x", deps.now()).id);
    const model = scriptedModel([textResult("profesional")]);
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    expect(systemPromptOf(model, 0)).toContain("Torso (lunes): Press banca, *Press militar, Remo con barra");
  });

  it("says when there is no injury and no routine", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("profesional")]);
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toContain("Sin lesiones registradas.");
    expect(system).toContain("Sin rutina activa.");
  });

  it("sends its fixed instructions marked for the prompt cache", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("profesional")]);
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const [fixed, perTurn] = systemMessagesOf(model, 0);
    expect(fixed?.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    for (const part of ["PERSONA", "ROL-FISIOTERAPEUTA", "PROMPT-FISIOTERAPEUTA", "CRITERIOS-FISIOTERAPIA"]) expect(fixed?.content).toContain(part);
    expect(perTurn?.content).toContain("\"weightKg\": 58");
  });

  it("keeps the injury it recorded when it fails before answering: protection first", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([toolCallResult("record_injury", knee)]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("rodilla")).rejects.toThrow();
    expect(deps.injuries.listActive()).toHaveLength(1);
  });

  it("loads its knowledge: the fixed part always recommends a professional and never diagnoses", () => {
    const dir = new URL("../../../../knowledge", import.meta.url).pathname;
    const loaded = loadPhysioKnowledge(dir);
    expect(loaded.role).toMatch(/fisioterapeuta/i);
    expect(loaded.role).toMatch(/profesional sanitario/i);
    expect(loaded.prompt).toMatch(/record_injury/);
    expect(loaded.prompt).toMatch(/update_injury/);
    expect(loaded.prompt).toMatch(/siempre[^.\n]*profesional sanitario/i);
    expect(loaded.prompt).toMatch(/nunca diagnostic/i);
    expect(loaded.prompt).toMatch(/cuanto antes/i);
  });
});

describe("physio review of a routine draft", () => {
  const shoulder = {
    zone: "Hombro derecho",
    description: "Molestia al empujar",
    diagnosed: false,
    restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [], notes: "Sin dolor al final del recorrido" },
  };
  const json = (value: unknown) => textResult(JSON.stringify(value), { input: 300, output: 40, cacheRead: 200 });

  it("returns the concerns as structured output, validated, and drops those about what the routine lacks", async () => {
    const { deps, lines } = physioFixture();
    deps.injuries.record(shoulder, deps.now());
    const model = scriptedModel([
      json({
        concerns: [
          { day: "torso", exercise: "press banca", reason: "Carga moderada por el hombro", suggestion: "Agarre neutro" },
          { day: "Brazos", exercise: "Curl", reason: "No existe", suggestion: null },
          { day: "Pierna", exercise: "Sentadilla", reason: "Barra alta sin dolor en el hombro", suggestion: null },
        ],
      }),
    ]);
    const review = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).review(routine());
    expect(review).toEqual({
      concerns: [
        { day: "Torso", exercise: "Press banca", reason: "Carga moderada por el hombro", suggestion: "Agarre neutro" },
        { day: "Pierna", exercise: "Sentadilla", reason: "Barra alta sin dolor en el hombro" },
      ],
      tokens: { input: 300, output: 40 },
    });
    // Structured output: the model was asked for JSON with the review's schema.
    expect(model.doGenerateCalls[0]?.responseFormat).toMatchObject({ type: "json" });
    expect(JSON.stringify(model.doGenerateCalls[0]?.responseFormat)).toContain("concerns");
    expect(model.doGenerateCalls[0]?.tools ?? []).toEqual([]);
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "specialist_completed");
    expect(entry).toMatchObject({ agent: "physio", mode: "review", concerns: 2 });
  });

  it("an empty list means the routine is fine", async () => {
    const { deps } = physioFixture();
    deps.injuries.record(shoulder, deps.now());
    const model = scriptedModel([json({ concerns: [] })]);
    expect((await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).review(routine())).concerns).toEqual([]);
  });

  it("works from its fixed knowledge, cached, plus the active injuries with their restrictions and the draft", async () => {
    const { deps } = physioFixture();
    deps.injuries.record(shoulder, deps.now());
    const model = scriptedModel([json({ concerns: [] })]);
    const draft = routine();
    draft.days[0]!.exercises[0]!.rir = 2;
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).review(draft);
    const [fixed, perCall] = systemMessagesOf(model, 0);
    expect(fixed?.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    for (const part of ["PERSONA", "ROL-FISIOTERAPEUTA", "PROMPT-FISIOTERAPEUTA", "CRITERIOS-FISIOTERAPIA"]) expect(fixed?.content).toContain(part);
    for (const part of [
      "Hombro derecho (id 1)",
      "evitar: brazos por encima de la cabeza. Matices: Sin dolor al final del recorrido",
      "Torso (lunes):",
      "- Press banca: 3 × 6–8 repeticiones, RIR 2",
      "- Sentadilla: 4 × 5–8 repeticiones",
    ]) {
      expect(perCall?.content).toContain(part);
    }
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt.filter((m) => m.role === "user"))).toMatch(/[Rr]evisa/);
  });

  it("fails when the answer does not match the schema: the code never takes an unvalidated review", async () => {
    const { deps } = physioFixture();
    deps.injuries.record(shoulder, deps.now());
    const model = scriptedModel([textResult("Todo bien, profesional.")]);
    await expect(createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).review(routine())).rejects.toThrow();
  });

  it("its prompt tells it how to review: only concerns tied to active injuries, concrete, per exercise, without diagnosing", () => {
    const dir = new URL("../../../../knowledge", import.meta.url).pathname;
    const { prompt } = loadPhysioKnowledge(dir);
    expect(prompt).toMatch(/## Revisar una rutina/);
    expect(prompt).toMatch(/lesiones activas/);
    expect(prompt).toMatch(/por ejercicio/);
    expect(prompt).toMatch(/lista vacía/);
    expect(prompt).toMatch(/no diagnostiques/i);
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

describe("physio web search", () => {
  const ask = async (injury: Parameters<ReturnType<typeof physioFixture>["deps"]["injuries"]["record"]>[0] | null) => {
    const { deps } = physioFixture();
    if (injury !== null) deps.injuries.record(injury, deps.now());
    const { source, queries } = webSource();
    const model = scriptedModel([
      toolCallResult("search_web", { query: "condromalacia rotuliana" }),
      toolCallResult("search_web", { query: "otra" }),
      textResult("Consulta a un profesional sanitario."),
    ]);
    const answer = await createPhysio({ ...deps, webSearch: source, model, knowledge, maxSteps: 10 }).ask("¿Qué es?");
    return { queries, answer };
  };

  it("does not search without an active injury that a professional has named", async () => {
    expect((await ask(null)).queries).toEqual([]);
    expect((await ask(knee)).queries).toEqual([]);
    expect((await ask({ ...knee, diagnosed: true })).queries).toEqual([]);
  });

  it("searches once with a written diagnosis, and cites it after the health notice", async () => {
    const { queries, answer } = await ask({ ...knee, diagnosed: true, diagnosis: "Condromalacia rotuliana" });
    expect(queries).toEqual(["condromalacia rotuliana"]);
    expect(answer.reply).toBe("Consulta a un profesional sanitario.\n\nResultados consultados:\nhttps://ejemplo.es/a");
  });

  it("does not search for symptoms, although there is a diagnosis", async () => {
    const { deps } = physioFixture();
    deps.injuries.record({ ...knee, diagnosed: true, diagnosis: "Condromalacia rotuliana" }, deps.now());
    const { source, queries } = webSource();
    const model = scriptedModel([
      toolCallResult("search_web", { query: "dolor de hombro al levantar el brazo causas" }),
      toolCallResult("search_web", { query: "CONDROMALACIA qué es" }),
      textResult("Consulta a un profesional sanitario."),
    ]);
    await createPhysio({ ...deps, webSearch: source, model, knowledge, maxSteps: 10 }).ask("Me duele el hombro");
    expect(queries).toEqual(["CONDROMALACIA qué es"]);
  });

  it("does not have search_web without a source, nor in the review of a routine", async () => {
    const { deps } = physioFixture();
    const model = scriptedModel([textResult("Consulta a un profesional.")]);
    await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    expect(toolNames(model)).not.toContain("search_web");
    const review = scriptedModel([textResult(JSON.stringify({ concerns: [] }))]);
    await createPhysio({ ...deps, webSearch: webSource().source, model: review, knowledge, maxSteps: 10 }).review(routine());
    expect(toolNames(review)).toEqual([]);
  });
});

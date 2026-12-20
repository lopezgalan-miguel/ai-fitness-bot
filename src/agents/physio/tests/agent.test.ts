import { describe, expect, it } from "vitest";
import { scriptedModel, systemMessagesOf, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { createPhysio, loadPhysioKnowledge, PROFESSIONAL_ADVICE } from "../agent.ts";
import { physioFixture } from "./fixtures.ts";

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
    const model = scriptedModel([textResult("Registrada. PROFESIONAL sanitario, cuanto antes.")]);
    const answer = await createPhysio({ ...deps, model, knowledge, maxSteps: 10 }).ask("Me duele la rodilla");
    expect(answer.reply).toBe("Registrada. PROFESIONAL sanitario, cuanto antes.");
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

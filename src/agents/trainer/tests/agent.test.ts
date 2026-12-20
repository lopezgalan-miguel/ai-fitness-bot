import { describe, expect, it } from "vitest";
import { scriptedModel, systemMessagesOf, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { createTrainer, loadTrainerKnowledge } from "../agent.ts";
import { saveRoutine } from "../tools/index.ts";
import { routine, trainerFixture } from "./fixtures.ts";

const knowledge = { persona: "PERSONA", role: "ROL-ENTRENADOR", prompt: "PROMPT-ENTRENADOR", criteria: "CRITERIOS-ENTRENAMIENTO" };

describe("trainer agent", () => {
  it("answers with the last text and reports the draft it saved, from code", async () => {
    const { deps } = trainerFixture();
    const model = scriptedModel([
      toolCallResult("save_plan", { plan: routine(), reason: "Primera rutina" }),
      textResult("Borrador de rutina listo: tres días."),
    ]);
    const trainer = createTrainer({ ...deps, model, knowledge, maxSteps: 10 });
    const answer = await trainer.ask("Prepara la rutina de la fase activa");
    expect(answer).toEqual({ reply: "Borrador de rutina listo: tres días.", draftPlanId: 1, injuryRelated: false });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("Prepara la rutina de la fase activa");
    expect(deps.plans.get(1)).toMatchObject({ type: "training", status: "draft" });
  });

  it("logs «press banca 4x8 con 80» through log_workout and reports no draft", async () => {
    const { deps, lines } = trainerFixture();
    const model = scriptedModel([
      toolCallResult("log_workout", { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] }),
      textResult("Registrado: press banca, 4 series de 8 con 80 kg."),
    ]);
    const answer = await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("press banca 4x8 con 80");
    expect(answer).toEqual({ reply: "Registrado: press banca, 4 series de 8 con 80 kg.", draftPlanId: null, injuryRelated: false });
    expect(deps.workouts.sessions({ fromDate: "2026-01-01" })[0]?.sets).toHaveLength(4);
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "specialist_completed");
    expect(entry).toMatchObject({ agent: "trainer", tools: ["log_workout"] });
  });

  it("passes the user's yes to a generic routine on to save_plan", async () => {
    const { deps } = trainerFixture({ smartGoal: false });
    const script = () => [toolCallResult("save_plan", { plan: routine(), reason: "Genérica" }), textResult("ok")];
    expect(await createTrainer({ ...deps, model: scriptedModel(script()), knowledge, maxSteps: 10 }).ask("rutina")).toMatchObject({
      draftPlanId: null,
    });
    expect(
      await createTrainer({ ...deps, model: scriptedModel(script()), knowledge, maxSteps: 10 }).ask("rutina", { generic: true }),
    ).toMatchObject({ draftPlanId: 1 });
    expect(deps.plans.get(1)?.content).toMatchObject({ generic: true });
  });

  it("works from its own context: persona, role, prompt, criteria, profile, phase, goal, routine and injuries", async () => {
    const { deps } = trainerFixture();
    const saved = saveRoutine(deps, { plan: routine(), reason: "Primera rutina" });
    deps.plans.activate(saved.ok ? saved.planId : -1);
    deps.injuries.record(
      {
        zone: "Rodilla izquierda",
        description: "Molestia al bajar escaleras",
        diagnosed: false,
        restrictions: { avoidPatterns: ["impact"], avoidMuscleGroups: [], notes: "Sin saltos" },
      },
      deps.now(),
    );
    const model = scriptedModel([textResult("ok")]);
    await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const system = systemPromptOf(model, 0);
    for (const part of [
      "PERSONA",
      "ROL-ENTRENADOR",
      "PROMPT-ENTRENADOR",
      "CRITERIOS-ENTRENAMIENTO",
      "\"experience\": \"beginner\"",
      "Recomposición",
      "sentadilla: de 60 a 80 kg antes del 2026-06-01",
      "Rutina activa: versión 1 (Recomposición)",
      "Torso (lunes), Pierna y torso (jueves), Artes marciales (sábado)",
      "Rodilla izquierda",
      "evitar: impacto y saltos. Matices: Sin saltos",
      "pendientes de confirmar",
    ]) {
      expect(system).toContain(part);
    }
    expect(model.doGenerateCalls[0]?.prompt.filter((m) => m.role !== "system")).toHaveLength(1);
  });

  it("says when there is no routine and no injury", async () => {
    const { deps } = trainerFixture();
    const model = scriptedModel([textResult("ok")]);
    await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toContain("Sin rutina activa.");
    expect(system).toContain("Sin lesiones activas.");
  });

  it("shows a pending routine draft", async () => {
    const { deps } = trainerFixture();
    saveRoutine(deps, { plan: routine(), reason: "Primera rutina" });
    const model = scriptedModel([textResult("ok")]);
    await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    expect(systemPromptOf(model, 0)).toContain("Borrador pendiente de confirmar: plan 1, versión 1. Motivo: Primera rutina.");
  });

  it("sends its fixed instructions marked for the prompt cache", async () => {
    const { deps } = trainerFixture();
    const model = scriptedModel([textResult("ok")]);
    await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("hola");
    const [fixed, perTurn] = systemMessagesOf(model, 0);
    expect(fixed?.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    for (const part of ["PERSONA", "ROL-ENTRENADOR", "PROMPT-ENTRENADOR", "CRITERIOS-ENTRENAMIENTO"]) expect(fixed?.content).toContain(part);
    expect(perTurn?.content).toContain("\"weightKg\": 61");
  });

  it("archives the draft it saved when it fails before answering: nobody has seen it", async () => {
    const { deps } = trainerFixture();
    const model = scriptedModel([toolCallResult("save_plan", { plan: routine(), reason: "x" })]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("rutina")).rejects.toThrow();
    expect(deps.plans.get(1)?.status).toBe("archived");
    expect(deps.plans.getLatestDraft("training")).toBeNull();
  });

  it("discards the workouts and activities it logged in a call that fails: they would be logged again", async () => {
    const { deps } = trainerFixture();
    // Logged in an earlier call: it stays.
    deps.workouts.logActivity({ date: "2026-01-14", type: "Judo", durationMin: 90, intensity: "high" }, new Date("2026-01-14T18:00:00Z"));
    const model = scriptedModel([
      toolCallResult("log_workout", { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] }),
      toolCallResult("log_activity", { type: "Boxeo", durationMin: 60, intensity: "high" }),
    ]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 3) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("press banca 4x8 con 80 y una hora de boxeo")).rejects.toThrow();
    expect(deps.workouts.sessions({ fromDate: "2000-01-01" })).toEqual([]);
    expect(deps.workouts.activities({ fromDate: "2000-01-01" }).map((a) => a.type)).toEqual(["Judo"]);
  });

  it("says, from code, when its answer touched an injury: a warning on a logged exercise", async () => {
    const { deps } = trainerFixture();
    deps.injuries.record(
      { zone: "Hombro derecho", description: "Molestia al empujar", diagnosed: false, restrictions: { avoidPatterns: ["horizontal_push"], avoidMuscleGroups: [] } },
      new Date("2026-01-10T10:00:00Z"),
    );
    const model = scriptedModel([
      toolCallResult("log_workout", { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] }),
      textResult("Registrado, aunque choca con tu hombro."),
    ]);
    const answer = await createTrainer({ ...deps, model, knowledge, maxSteps: 10 }).ask("press banca 4x8 con 80");
    expect(answer).toMatchObject({ injuryRelated: true });
  });

  it("loads its knowledge from knowledge/ and its own prompt.md", () => {
    const dir = new URL("../../../../knowledge", import.meta.url).pathname;
    const loaded = loadTrainerKnowledge(dir);
    expect(loaded.role).toMatch(/entrenador/i);
    expect(loaded.prompt).toMatch(/log_workout/);
    expect(loaded.prompt).toMatch(/save_plan/);
  });

  it("asks for the routine day, the patterns of an activity and the sessions per week of a rotation", () => {
    const { prompt } = loadTrainerKnowledge(new URL("../../../../knowledge", import.meta.url).pathname);
    expect(prompt).toMatch(/routineDay/);
    expect(prompt).toMatch(/sessionsPerWeek/);
    expect(prompt).toMatch(/striking/);
    expect(prompt).toMatch(/get_workout_history/);
  });
});

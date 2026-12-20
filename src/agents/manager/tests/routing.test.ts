import { beforeEach, describe, expect, it } from "vitest";
import { createAgent, type AgentDeps } from "../agent.ts";
import { PROFESSIONAL_ADVICE } from "../../physio/agent.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;
const SHOULDER = {
  zone: "Hombro derecho",
  description: "Dolor al levantar el brazo",
  diagnosed: false,
  restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [] },
};
/** A fictitious stored routine, as the trainer's save_plan stores it. */
const ROUTINE = {
  plan: {
    days: [
      { name: "Torso", weekday: "mon", exercises: [{ exercise: "Press militar", sets: 3, repMin: 8, repMax: 10 }] },
      { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }] },
    ],
    progression: "Doble progresión.",
  },
  phase: "Fuerza",
  generic: false,
  weeklySets: { shoulders: 3, quads: 4 },
  lowVolume: [],
};

let clock: Date;
let base: Omit<AgentDeps, "model">;
let calls: string[];
let physioReply: string;

beforeEach(() => {
  const db = openDatabase(":memory:");
  clock = new Date("2026-01-15T12:00:00Z");
  calls = [];
  physioReply = "He registrado la molestia del hombro; propongo evitar los brazos por encima de la cabeza.";
  const injuries = new InjuriesRepo(db, USER_ID);
  const plans = new PlansRepo(db, USER_ID);
  const exercises = new ExercisesRepo(db, USER_ID);
  exercises.upsertSeed([
    { name: "Press militar", aliases: [], muscleGroup: "shoulders", secondaryGroups: ["triceps"], patterns: ["overhead", "axial_load"] },
    { name: "Sentadilla", aliases: [], muscleGroup: "quads", secondaryGroups: ["glutes"], patterns: ["squat", "axial_load"] },
  ]);
  base = {
    profiles: new ProfileRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    goalPhases: new GoalPhasesRepo(db, USER_ID),
    goals: new GoalsRepo(db, USER_ID),
    plans,
    injuries,
    exercises,
    dietitian: {
      ask: async () => {
        calls.push("dietitian");
        return { reply: "Tu dieta: 2162 kcal.", draftPlanId: null };
      },
    },
    trainer: {
      ask: async (request, options) => {
        calls.push(`trainer:${request}:${options.generic === true}`);
        if (request.startsWith("Rutina")) {
          const { id } = plans.saveDraft("training", ROUTINE, "Primera rutina", clock);
          return { reply: "Borrador de rutina: torso el lunes y pierna el jueves.", draftPlanId: id };
        }
        return { reply: "Press banca: 4 series de 8 con 80 kg, igual que la última vez. Próxima: 80 kg a 9.", draftPlanId: null };
      },
    },
    physio: {
      ask: async () => {
        calls.push("physio");
        const id = injuries.record(SHOULDER, clock);
        return { reply: physioReply, injuryIds: [id] };
      },
    },
    criteria: TEST_CRITERIA,
    knowledge: { persona: "PERSONA-DE-PRUEBA", prompt: "PROMPT-DEL-MANAGER", criteria: null },
    logger: createLogger("debug", () => {}),
    maxSteps: 8,
    historyMaxMessages: 30,
    timezone: "Europe/Madrid",
    now: () => clock,
  };
});

describe("routing to the trainer and the physio", () => {
  it("labels the reply as the trainer's when only the trainer answered", async () => {
    const model = scriptedModel([
      toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" }),
      textResult("Apuntado: 4 series de 8 con 80 kg. La próxima, 80 kg a 9."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Press banca 4x8 con 80");
    expect(calls).toEqual(["trainer:Registra: press banca 4x8 con 80:false"]);
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain("Próxima: 80 kg a 9");
    expect(reply.speaker).toBe("trainer");
  });

  it("passes on whether the user accepted a generic routine", async () => {
    const model = scriptedModel([toolCallResult("ask_trainer", { request: "Rutina genérica", generic: true }), textResult("¿La activo?")]);
    await createAgent({ ...base, model }).runTurn("Sí, una genérica");
    expect(calls).toEqual(["trainer:Rutina genérica:true"]);
  });

  it("labels the reply as the physio's and adds the advice to see a professional when it is missing", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Le duele el hombro derecho al levantar el brazo" }),
      textResult("He apuntado lo del hombro. ¿Confirmas las restricciones?"),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro");
    expect(reply.speaker).toBe("physio");
    expect(reply.text).toBe(`He apuntado lo del hombro. ¿Confirmas las restricciones?\n\n${PROFESSIONAL_ADVICE}`);
  });

  it("does not repeat the advice when the reply already recommends a professional", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      textResult("Apuntado. Te recomiendo que lo valore un profesional sanitario."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro");
    expect(reply.text).toBe("Apuntado. Te recomiendo que lo valore un profesional sanitario.");
  });

  it("answers as the manager when two specialists answered in the same turn", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      toolCallResult("ask_trainer", { request: "Adapta la rutina al hombro" }),
      textResult("Lo hemos visto entre los dos."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro, ¿cambio la rutina?");
    expect(reply.speaker).toBe("manager");
    // The physio answered, so the safety net still applies.
    expect(reply.text).toContain(PROFESSIONAL_ADVICE);
  });

  it("answers as the manager when the physio failed, without the advice of a physio that never answered", async () => {
    const model = scriptedModel([toolCallResult("ask_physio", { request: "Hombro" }), textResult("Ahora no puede responder.")]);
    const reply = await createAgent({
      ...base,
      model,
      physio: { ask: async () => Promise.reject(new Error("x")) },
    }).runTurn("Me duele el hombro");
    expect(reply).toEqual({ text: "Ahora no puede responder.", speaker: "manager" });
  });

  it("only confirms injury restrictions in a later turn, after the user saw them", async () => {
    const first = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      toolCallResult("confirm_injury_restrictions", { injuryId: 1 }),
      textResult("Propongo evitar los brazos por encima de la cabeza. ¿Te parece bien?"),
    ]);
    await createAgent({ ...base, model: first }).runTurn("Me duele el hombro");
    expect(JSON.stringify(first.doGenerateCalls[2]?.prompt)).toContain("espera a que las confirme");
    expect(base.injuries.get(1)?.restrictionsConfirmed).toBe(false);

    clock = new Date("2026-01-15T12:05:00Z");
    const second = scriptedModel([toolCallResult("confirm_injury_restrictions", { injuryId: 1 }), textResult("Confirmadas.")]);
    await createAgent({ ...base, model: second }).runTurn("Sí, de acuerdo");
    expect(base.injuries.get(1)?.restrictionsConfirmed).toBe(true);
    expect(systemPromptOf(second, 0)).toMatch(/Hombro derecho \(id 1\).*pendientes de confirmar/i);
  });

  it("keeps the injuries of a turn that fails, and discards its routine drafts", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      toolCallResult("ask_trainer", { request: "Rutina" }),
    ]);
    const original = model.doGenerate;
    let n = 0;
    model.doGenerate = async (options) => {
      n += 1;
      if (n === 3) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createAgent({ ...base, model }).runTurn("Me duele el hombro y quiero rutina")).rejects.toThrow();
    expect(base.injuries.listActive()).toHaveLength(1);
    expect(base.plans.getLatestDraft("training")).toBeNull();
  });

  it("shows the active routine, the pending draft and the injuries with their restrictions in the context", async () => {
    base.plans.activate(base.plans.saveDraft("training", ROUTINE, "Primera rutina", new Date("2026-01-10T10:00:00Z")).id);
    base.plans.saveDraft("training", { ...ROUTINE, generic: true }, "Cambio de días", new Date("2026-01-11T10:00:00Z"));
    base.injuries.record(SHOULDER, new Date("2026-01-12T10:00:00Z"));
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toMatch(/Rutina activa: versión 1 \(Fuerza\)/);
    expect(system).toMatch(/Borrador de rutina pendiente de confirmar: plan 2, versión 2/);
    expect(system).not.toContain("llega con el entrenador");
    expect(system).toMatch(/Hombro derecho \(id 1\).*evitar: brazos por encima de la cabeza.*pendientes de confirmar/i);
    // Computed by code: the active routine clashes with the new injury.
    expect(system).toMatch(/La rutina activa choca con lesiones activas.*Torso: Press militar choca con la lesión de Hombro derecho \(id 1\)/s);
  });

  it("says there are no injuries and no routine when there are none", async () => {
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toContain("Sin rutina activa.");
    expect(system).toContain("Sin lesiones activas.");
    expect(system).not.toContain("choca");
  });

  it("refuses to activate a routine that clashes with an injury recorded after the draft", async () => {
    const draft = scriptedModel([toolCallResult("ask_trainer", { request: "Rutina de fuerza" }), textResult("¿La activo?")]);
    await createAgent({ ...base, model: draft }).runTurn("Hazme una rutina");
    base.injuries.record(SHOULDER, new Date("2026-01-15T12:01:00Z"));

    clock = new Date("2026-01-15T12:05:00Z");
    const confirm = scriptedModel([toolCallResult("activate_plan", { planId: 1 }), textResult("No puedo activarla.")]);
    await createAgent({ ...base, model: confirm }).runTurn("Sí, actívala");
    expect(base.plans.getActive("training")).toBeNull();
    expect(JSON.stringify(confirm.doGenerateCalls[1]?.prompt)).toContain("choca con la lesión de Hombro derecho");
  });
});

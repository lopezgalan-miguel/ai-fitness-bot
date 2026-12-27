import { beforeEach, describe, expect, it } from "vitest";
import { createAgent, INCOMPLETE_TURN_REPLY, type AgentDeps } from "../agent.ts";
import { PROFESSIONAL_ADVICE } from "../../physio/agent.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { WorkoutsRepo } from "../../../storage/repos/workouts-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { COMPLETE_PROFILE, finishOnboarding } from "../../../../tests/helpers/onboarding.ts";
import { proactiveStores } from "../../../../tests/helpers/team.ts";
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
  const workouts = new WorkoutsRepo(db, USER_ID);
  // The onboarding is over: the specialists' labels are tested outside of it.
  const profiles = new ProfileRepo(db, USER_ID);
  const goalPhases = new GoalPhasesRepo(db, USER_ID);
  const goals = new GoalsRepo(db, USER_ID);
  finishOnboarding({ profiles, goalPhases, goals }, clock);
  exercises.upsertSeed([
    { name: "Press militar", aliases: [], muscleGroup: "shoulders", secondaryGroups: ["triceps"], patterns: ["overhead", "axial_load"] },
    { name: "Sentadilla", aliases: [], muscleGroup: "quads", secondaryGroups: ["glutes"], patterns: ["squat", "axial_load"] },
  ]);
  base = {
    profiles,
    meals: new MealsRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    goalPhases,
    goals,
    plans,
    injuries,
    exercises,
    workouts,
    ...proactiveStores(db, USER_ID),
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
          return { reply: "Borrador de rutina: torso el lunes y pierna el jueves.", draftPlanId: id, injuryRelated: false };
        }
        if (request.startsWith("Press militar")) {
          return { reply: "Registrado; el press militar choca con la lesión del hombro.", draftPlanId: null, injuryRelated: true };
        }
        workouts.logActivity({ date: "2026-01-15", type: "Boxeo", durationMin: 60, intensity: "high" }, clock);
        return {
          reply: "Press banca: 4 series de 8 con 80 kg, igual que la última vez. Próxima: 80 kg a 9.",
          draftPlanId: null,
          injuryRelated: false,
        };
      },
    },
    physio: {
      ask: async () => {
        calls.push("physio");
        const id = injuries.record(SHOULDER, clock);
        return { reply: physioReply, injuryIds: [id] };
      },
      review: async () => {
        calls.push("physio:review");
        return { concerns: [], tokens: { input: 0, output: 0 } };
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

  it("during the onboarding, signs as the manager a reply written after asking the physio: the injury questions are part of the interview", async () => {
    const { weeklyFoodBudgetEur: _, ...unfinished } = COMPLETE_PROFILE;
    base.profiles.save(unfinished, clock);
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Molestia en el hombro" }),
      textResult("Ya te tengo. Mientras tanto, el fisioterapeuta propone evitar los brazos por encima de la cabeza."),
    ]);
    expect((await createAgent({ ...base, model }).runTurn("Tengo una lesión en el hombro")).speaker).toBe("manager");
  });

  it("during the onboarding, a turn without the physio keeps its specialist's label", async () => {
    const { weeklyFoodBudgetEur: _, ...unfinished } = COMPLETE_PROFILE;
    base.profiles.save(unfinished, clock);
    const model = scriptedModel([toolCallResult("ask_trainer", { request: "Rutina genérica", generic: true }), textResult("¿La activo?")]);
    expect((await createAgent({ ...base, model }).runTurn("Sí, una genérica")).speaker).toBe("trainer");
  });

  it("during the onboarding, still falls back to the physio's own answer, with its label, when the manager wrote nothing", async () => {
    const { weeklyFoodBudgetEur: _, ...unfinished } = COMPLETE_PROFILE;
    base.profiles.save(unfinished, clock);
    const model = scriptedModel([toolCallResult("ask_physio", { request: "Hombro" }), textResult("")]);
    expect((await createAgent({ ...base, model }).runTurn("Tengo una lesión en el hombro")).speaker).toBe("physio");
  });

  it("does not repeat the advice when the reply already recommends a professional", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      textResult("Apuntado. Te recomiendo que lo valore un profesional sanitario."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro");
    expect(reply.text).toBe("Apuntado. Te recomiendo que lo valore un profesional sanitario.");
  });

  it("does not add the advice when the reply already recommends a professional in other words", async () => {
    const text =
      "Tres semanas con molestia y sin diagnóstico ya merecen que te lo vea un fisioterapeuta o un médico. ¿Confirmas las restricciones?";
    const model = scriptedModel([toolCallResult("ask_physio", { request: "Hombro" }), textResult(text)]);
    expect((await createAgent({ ...base, model }).runTurn("Me duele el hombro")).text).toBe(text);
  });

  it("adds the advice when the reply only mentions a professional without recommending one", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      textResult("No sustituyo a un profesional, pero he apuntado lo del hombro."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro");
    expect(reply.text).toBe(`No sustituyo a un profesional, pero he apuntado lo del hombro.\n\n${PROFESSIONAL_ADVICE}`);
  });

  it("answers as the manager when it also conducted the onboarding in the turn, even if only the physio answered", async () => {
    const phases = {
      finalGoal: "Perder grasa",
      phases: [{ name: "Perder grasa", focus: "Déficit moderado", energy: "deficit", approxWeeks: 8 }],
      activePhase: 0,
    };
    const model = scriptedModel([
      toolCallResult("set_goal_phases", phases),
      toolCallResult("ask_physio", { request: "Hombro: ahora tiene hinchazón" }),
      textResult("Fases guardadas. Lo de la hinchazón cambia las cosas: que te lo vea un médico cuanto antes."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me encajan las fases. Por cierto, el hombro se ha hinchado");
    expect(base.goalPhases.get()?.phases).toHaveLength(1);
    expect(reply.speaker).toBe("manager");
  });

  it("keeps the specialist's label when the manager's own call failed and changed nothing", async () => {
    const model = scriptedModel([
      toolCallResult("activate_plan", { planId: 99 }),
      toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" }),
      textResult("He registrado el press banca. La próxima, 80 kg a 9."),
    ]);
    expect((await createAgent({ ...base, model }).runTurn("Press banca 4x8 con 80")).speaker).toBe("trainer");
  });

  it("keeps the physio's label when the manager only read data besides asking the physio", async () => {
    const model = scriptedModel([
      toolCallResult("get_profile", {}),
      toolCallResult("ask_physio", { request: "Hombro" }),
      textResult("He apuntado lo del hombro. Que te lo vea un fisioterapeuta."),
    ]);
    expect((await createAgent({ ...base, model }).runTurn("Me duele el hombro")).speaker).toBe("physio");
  });

  it("without text from the manager, falls back to the only specialist's answer with its label, even if the manager acted", async () => {
    const model = scriptedModel([
      toolCallResult("confirm_injury_restrictions", { injuryId: 1 }),
      toolCallResult("ask_physio", { request: "Hombro" }),
      textResult(""),
    ]);
    expect(await createAgent({ ...base, model }).runTurn("Me duele el hombro")).toEqual({
      text: `He registrado la molestia del hombro; propongo evitar los brazos por encima de la cabeza.\n\n${PROFESSIONAL_ADVICE}`,
      speaker: "physio",
    });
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

  it("answers as the manager when the physio failed, and still recommends a professional: the turn was about an injury", async () => {
    const model = scriptedModel([toolCallResult("ask_physio", { request: "Hombro" }), textResult("Ahora no puede responder.")]);
    const reply = await createAgent({
      ...base,
      model,
      physio: { ...base.physio, ask: async () => Promise.reject(new Error("x")) },
    }).runTurn("Me duele el hombro");
    expect(reply).toEqual({ text: `Ahora no puede responder.\n\n${PROFESSIONAL_ADVICE}`, speaker: "manager" });
  });

  it("adds the advice when the trainer's answer touched an injury, and not otherwise", async () => {
    const warned = scriptedModel([toolCallResult("ask_trainer", { request: "Press militar 3x8 con 40" }), textResult("Apuntado, pero ojo con el hombro.")]);
    const reply = await createAgent({ ...base, model: warned }).runTurn("Press militar 3x8 con 40");
    expect(reply).toEqual({ text: `Apuntado, pero ojo con el hombro.\n\n${PROFESSIONAL_ADVICE}`, speaker: "trainer" });

    const plain = scriptedModel([toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" }), textResult("Apuntado.")]);
    expect((await createAgent({ ...base, model: plain }).runTurn("Press banca 4x8 con 80")).text).toBe("Apuntado.");
  });

  it("without text from the manager, returns the reply of the only specialist that answered, with its label", async () => {
    const model = scriptedModel([toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" }), textResult("")]);
    expect(await createAgent({ ...base, model }).runTurn("Press banca 4x8 con 80")).toEqual({
      text: "Press banca: 4 series de 8 con 80 kg, igual que la última vez. Próxima: 80 kg a 9.",
      speaker: "trainer",
    });

    const physio = scriptedModel([toolCallResult("ask_physio", { request: "Hombro" }), textResult("")]);
    expect(await createAgent({ ...base, model: physio }).runTurn("Me duele el hombro")).toEqual({
      text: `He registrado la molestia del hombro; propongo evitar los brazos por encima de la cabeza.\n\n${PROFESSIONAL_ADVICE}`,
      speaker: "physio",
    });

    const both = scriptedModel([
      toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" }),
      toolCallResult("ask_dietitian", { request: "Dieta" }),
      textResult(""),
    ]);
    expect(await createAgent({ ...base, model: both }).runTurn("Press banca y dieta")).toEqual({ text: INCOMPLETE_TURN_REPLY, speaker: "manager" });
  });

  it("discards the workouts and activities logged in a turn that fails: the user will tell them again", async () => {
    base.workouts.logActivity({ date: "2026-01-14", type: "Judo", durationMin: 90, intensity: "high" }, new Date("2026-01-14T18:00:00Z"));
    const model = scriptedModel([toolCallResult("ask_trainer", { request: "Registra: press banca 4x8 con 80" })]);
    const original = model.doGenerate;
    let n = 0;
    model.doGenerate = async (options) => {
      n += 1;
      if (n === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createAgent({ ...base, model }).runTurn("Press banca 4x8 con 80 y una hora de boxeo")).rejects.toThrow();
    expect(base.workouts.activities({ fromDate: "2000-01-01" }).map((a) => a.type)).toEqual(["Judo"]);
  });

  it("discards the pending meal logged in a turn that fails: the user never saw it", async () => {
    const meal = (description: string) => ({
      description,
      eatenAt: clock,
      items: [],
      totals: { kcal: 400, proteinG: 30, carbsG: 40, fatG: 10 },
      origin: "text" as const,
      confidence: "high" as const,
    });
    const earlier = base.meals.savePending(meal("Desayuno"), new Date("2026-01-15T08:00:00Z"));
    const dietitian = {
      ask: async () => {
        base.meals.savePending(meal("Almuerzo"), clock);
        return { reply: "Almuerzo pendiente.", draftPlanId: null };
      },
    };
    const model = scriptedModel([toolCallResult("ask_dietitian", { request: "Registra arroz con pollo" })]);
    const original = model.doGenerate;
    let n = 0;
    model.doGenerate = async (options) => {
      n += 1;
      if (n === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createAgent({ ...base, dietitian, model }).runTurn("He comido arroz con pollo")).rejects.toThrow();
    expect(base.meals.listPending()[0]?.id).toBe(earlier.id);
  });

  it("shows the manager every pending meal and the recent ones, with their type and day", async () => {
    const values = { items: [], totals: { kcal: 400, proteinG: 30, carbsG: 40, fatG: 10 }, origin: "text" as const, confidence: "high" as const };
    base.meals.confirm(base.meals.savePending({ ...values, type: "breakfast", description: "Avena", eatenAt: new Date("2026-01-14T08:00:00Z") }).id);
    base.meals.savePending({ ...values, type: "lunch", description: "Lentejas", eatenAt: new Date("2026-01-14T13:00:00Z") });
    base.meals.savePending({ ...values, type: "extra", description: "Plátano", eatenAt: clock });
    const model = scriptedModel([textResult("Hola")]);
    await createAgent({ ...base, model }).runTurn("Hola");
    const prompt = systemPromptOf(model, 0);
    expect(prompt).toContain("Registrada: id 1, Desayuno de ayer, miércoles 14, «Avena», 400 kcal");
    expect(prompt).toContain("Comida pendiente de confirmar: id 2, Comida de ayer, miércoles 14, «Lentejas»");
    expect(prompt).toContain("Comida pendiente de confirmar: id 3, Comida extra de hoy, jueves 15, «Plátano»");
  });

  it("shows the manager the pending meal with its id, so it can confirm it with the user's yes", async () => {
    base.meals.savePending(
      {
        description: "Arroz con pollo",
        eatenAt: clock,
        items: [],
        totals: { kcal: 540.5, proteinG: 30, carbsG: 70, fatG: 15 },
        origin: "photo",
        confidence: "medium",
      },
      new Date("2026-01-15T11:58:00Z"),
    );
    const model = scriptedModel([textResult("¿La registro?")]);
    await createAgent({ ...base, model }).runTurn("¿Qué te parece?");
    expect(systemPromptOf(model, 0)).toContain("Comida pendiente de confirmar: id 1, Comida sin tipo de hoy, jueves 15, «Arroz con pollo», 541 kcal (estimada a partir de una foto).");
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

  it("shows, by code, the week of the active routine and offers a new one once it has completed its duration", async () => {
    base.plans.activate(base.plans.saveDraft("training", { ...ROUTINE, durationWeeks: 8, startedOn: null }, "x", clock).id, new Date("2026-01-01T10:00:00Z"));
    const early = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model: early }).runTurn("hola");
    const first = systemPromptOf(early, 0);
    expect(first).toContain("Rutina activa: semana 3 de 8.");
    expect(first).toMatch(/hasta la semana 6 solo admite variaciones pequeñas/);
    expect(first).not.toContain("ha cumplido su duración");
    clock = new Date("2026-02-19T12:00:00Z");
    const later = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model: later }).runTurn("hola");
    const second = systemPromptOf(later, 0);
    expect(second).toContain("Rutina activa: semana 8 de 8.");
    expect(second).toMatch(/ha cumplido su duración.*ofrece/);
  });

  it("an active routine saved before durations existed takes the default duration of the criteria", async () => {
    base.plans.activate(base.plans.saveDraft("training", ROUTINE, "x", clock).id, new Date("2025-11-01T10:00:00Z"));
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Rutina activa: semana 11 de 7\..*ha cumplido su duración/s);
  });

  it("has the physio review the routine draft in the same ask_trainer when there is an active injury", async () => {
    const model = scriptedModel([
      toolCallResult("ask_physio", { request: "Hombro" }),
      toolCallResult("ask_trainer", { request: "Rutina de fuerza con el hombro" }),
      textResult("Te propongo esta rutina, revisada por el fisioterapeuta."),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Me duele el hombro y quiero rutina");
    expect(calls).toEqual(["physio", "trainer:Rutina de fuerza con el hombro:false", "physio:review"]);
    expect(JSON.stringify(model.doGenerateCalls[2]?.prompt)).toContain('"review":{"rounds":1,"cautions":[]}');
    expect(reply.text).toContain(PROFESSIONAL_ADVICE);
  });

  it("a routine reviewed by the physio is about an injury even if only the trainer answered", async () => {
    base.injuries.record(SHOULDER, new Date("2026-01-14T10:00:00Z"));
    const model = scriptedModel([toolCallResult("ask_trainer", { request: "Rutina de fuerza" }), textResult("Aquí tienes la rutina.")]);
    const reply = await createAgent({ ...base, model }).runTurn("Hazme una rutina");
    expect(calls).toEqual(["trainer:Rutina de fuerza:false", "physio:review"]);
    expect(reply).toEqual({ text: `Aquí tienes la rutina.\n\n${PROFESSIONAL_ADVICE}`, speaker: "trainer" });
  });

  it("shows the exercises with a caution of the physio, with their asterisk and note, in the active routine and the draft", async () => {
    const cautious = structuredClone(ROUTINE);
    (cautious.plan.days[1]!.exercises[0] as { caution?: string }).caution = "Barra alta sin dolor";
    base.plans.activate(base.plans.saveDraft("training", cautious, "Primera rutina", new Date("2026-01-10T10:00:00Z")).id);
    const draft = structuredClone(ROUTINE);
    (draft.plan.days[0]!.exercises[0] as { caution?: string }).caution = "Rango sin dolor";
    base.plans.saveDraft("training", draft, "Cambio", new Date("2026-01-11T10:00:00Z"));
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toMatch(/Rutina activa: versión 1[\s\S]*Pierna: \*Sentadilla\. Cuidado: Barra alta sin dolor/);
    expect(system).toMatch(/Borrador de rutina pendiente[\s\S]*Torso: \*Press militar\. Cuidado: Rango sin dolor/);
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
    const reply = await createAgent({ ...base, model: confirm }).runTurn("Sí, actívala");
    expect(base.plans.getActive("training")).toBeNull();
    expect(JSON.stringify(confirm.doGenerateCalls[1]?.prompt)).toContain("choca con la lesión de Hombro derecho");
    // The refusal is about an injury: the reply recommends a professional.
    expect(reply.text).toBe(`No puedo activarla.\n\n${PROFESSIONAL_ADVICE}`);
  });
});

describe("web sources in the manager's reply", () => {
  const url = "https://ejemplo.es/avena";
  const dietitian = { ask: async () => ({ reply: `370 kcal (${url})`, draftPlanId: null, webSources: { kind: "saved" as const, urls: [url] } }) };
  const run = (text: string) =>
    createAgent({ ...base, dietitian, model: scriptedModel([toolCallResult("ask_dietitian", { request: "Avena" }), textResult(text)]) }).runTurn("¿Avena?");

  it("keeps the source the manager leaves out, with the specialist's label", async () => {
    expect(await run("La avena tiene 370 kcal.")).toEqual({ text: `La avena tiene 370 kcal.\n\nFuentes:\n${url}`, speaker: "dietitian" });
  });

  it("does not repeat a source already cited", async () => {
    expect((await run(`370 kcal, según ${url}.`)).text).toBe(`370 kcal, según ${url}.`);
  });

  it("never offers the search to the manager", async () => {
    const model = scriptedModel([textResult("Hola")]);
    await createAgent({ ...base, model }).runTurn("Hola");
    expect((model.doGenerateCalls[0]?.tools ?? []).map((t) => t.name)).not.toContain("search_web");
  });
});

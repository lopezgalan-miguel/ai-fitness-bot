import { beforeEach, describe, expect, it } from "vitest";
import { createAgent, INCOMPLETE_TURN_REPLY, type AgentDeps } from "../agent.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { idleTrainingTeam } from "../../../../tests/helpers/team.ts";
import { scriptedModel, systemMessagesOf, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;
/** A stored diet made inside the test ranges, as save_plan stores it. */
const SAFE_DIET = {
  targets: { targetKcal: 2162 },
  phase: "Recomposición",
  energy: "maintenance",
  settings: { energyPct: null, proteinGPerKg: 2, fatPctOfCalories: 25 },
};

let lines: string[];
let base: Omit<AgentDeps, "model">;
let dietitianRequests: string[];

beforeEach(() => {
  const db = openDatabase(":memory:");
  lines = [];
  dietitianRequests = [];
  base = {
    profiles: new ProfileRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    goalPhases: new GoalPhasesRepo(db, USER_ID),
    goals: new GoalsRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    ...idleTrainingTeam(db, USER_ID),
    dietitian: {
      ask: async (request: string) => {
        dietitianRequests.push(request);
        const { id } = base.plans.saveDraft("diet", SAFE_DIET, "Primera dieta", base.now!());
        return { reply: "Borrador de dieta listo: 2162 kcal.", draftPlanId: id };
      },
    },
    criteria: TEST_CRITERIA,
    knowledge: { persona: "PERSONA-DE-PRUEBA", prompt: "PROMPT-DEL-MANAGER", criteria: null },
    logger: createLogger("debug", (line) => lines.push(line)),
    maxSteps: 8,
    historyMaxMessages: 30,
    timezone: "Europe/Madrid",
    now: () => new Date("2026-01-15T12:00:00Z"),
  };
});

describe("runTurn", () => {
  it("lets the model save the profile with a tool and returns its final text", async () => {
    const model = scriptedModel([
      toolCallResult("update_profile", { goal: "Ganar fuerza", heightCm: 178 }),
      textResult("Apuntado. ¿Qué días puedes entrenar?"),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("Quiero ganar fuerza, mido 1,78");

    expect(reply).toEqual({ text: "Apuntado. ¿Qué días puedes entrenar?", speaker: "manager" });
    expect(base.profiles.get()).toEqual({ goal: "Ganar fuerza", heightCm: 178 });
  });

  it("stores the user message, the tool call, its result and the answer", async () => {
    const model = scriptedModel([toolCallResult("get_profile", {}), textResult("Hola")]);
    await createAgent({ ...base, model }).runTurn("hola");

    const stored = base.messages.unsummarized();
    expect(stored.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(stored[0]?.message).toEqual({ role: "user", content: "hola" });
    expect(stored.at(-1)?.tokens).toBe(230);
  });

  it("sends the persona and the profile as instructions and the history as messages", async () => {
    base.profiles.save({ goal: "Perder grasa" });
    const first = scriptedModel([textResult("Primera respuesta")]);
    await createAgent({ ...base, model: first }).runTurn("primer mensaje");

    const second = scriptedModel([textResult("Segunda respuesta")]);
    await createAgent({ ...base, model: second }).runTurn("segundo mensaje");

    const system = systemPromptOf(second, 0);
    expect(system).toContain("PERSONA-DE-PRUEBA");
    expect(system).toContain("PROMPT-DEL-MANAGER");
    expect(system).toContain("Perder grasa");
    const prompt = second.doGenerateCalls[0]?.prompt ?? [];
    const texts = JSON.stringify(prompt.filter((m) => m.role !== "system"));
    expect(texts.indexOf("primer mensaje")).toBeLessThan(texts.indexOf("Primera respuesta"));
    expect(texts.indexOf("Primera respuesta")).toBeLessThan(texts.indexOf("segundo mensaje"));
  });

  it("tells the model the goal phases and which one is active", async () => {
    base.goalPhases.save({
      finalGoal: "OBJETIVO-FINAL",
      phases: [
        { name: "FASE-UNO", focus: "Perder grasa", energy: "deficit" },
        { name: "FASE-DOS", focus: "Ganar músculo", energy: "surplus" },
      ],
      activePhase: 1,
    });
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toContain("OBJETIVO-FINAL");
    expect(system).toMatch(/FASE-DOS.*\(activa\)/);
    expect(system).not.toMatch(/FASE-UNO.*\(activa\)/);
    expect(system).toMatch(/FASE-DOS.*superávit/);
  });

  it("asks for phases when none are set", async () => {
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Sin fases/);
  });

  it("only fixes a SMART goal after the user confirms it in a later turn", async () => {
    base.profiles.save({ weightKg: 80, heightCm: 178 });
    base.goalPhases.save({ finalGoal: "Perder grasa", phases: [{ name: "Definición", focus: "Déficit" }] });
    let clock = new Date("2026-01-01T10:00:00Z");
    const deps = { ...base, now: () => clock };

    // Turn 1: the model proposes and, wrongly, tries to confirm straight away.
    const first = scriptedModel([
      toolCallResult("propose_goal", { targetWeightKg: 76, deadline: "2026-02-26" }),
      toolCallResult("confirm_goal", { goalId: 1 }),
      textResult("Te propongo llegar a 76 kg el 26 de febrero. ¿Te parece bien?"),
    ]);
    await createAgent({ ...deps, model: first }).runTurn("ponme un objetivo");
    expect(base.goals.get(1)?.status).toBe("proposed");
    expect(JSON.stringify(first.doGenerateCalls[2]?.prompt)).toContain("espera a que lo confirme");

    // Turn 2: the user says yes, so the confirmation goes through.
    clock = new Date("2026-01-01T10:05:00Z");
    const second = scriptedModel([toolCallResult("confirm_goal", { goalId: 1 }), textResult("Hecho.")]);
    await createAgent({ ...deps, model: second }).runTurn("Sí, adelante");
    expect(base.goals.get(1)?.status).toBe("active");
    expect(systemPromptOf(second, 0)).toMatch(/76 kg.*propuesto/);
  });

  it("gives the model a Spanish error and logs the call when a tool input is impossible", async () => {
    const model = scriptedModel([
      toolCallResult("update_profile", { heightCm: 500 }),
      textResult("¿Me confirmas tu altura?"),
    ]);
    await createAgent({ ...base, model }).runTurn("mido 5 metros");
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain("Datos no válidos");
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(
      expect.objectContaining({ msg: "tool_called", tool: "update_profile", ok: false }),
    );
    expect(base.profiles.get()).toBeNull();
  });

  it("keeps the text the model wrote alongside a tool call when the last step is empty", async () => {
    const model = scriptedModel([
      {
        ...toolCallResult("update_profile", { goal: "Ganar fuerza" }),
        content: [
          { type: "text", text: "Apuntado, guardo tu objetivo." },
          ...toolCallResult("update_profile", { goal: "Ganar fuerza" }).content,
        ],
      },
      textResult(""),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("quiero ganar fuerza");
    expect(reply.text).toBe("Apuntado, guardo tu objetivo.");
  });

  it("withdraws the goal proposals of a turn that fails, so they cannot be confirmed later", async () => {
    base.profiles.save({ weightKg: 80, heightCm: 178 });
    base.goalPhases.save({ finalGoal: "Perder grasa", phases: [{ name: "Definición", focus: "Déficit" }] });
    const clock = new Date("2026-01-01T10:00:00Z");
    const model = scriptedModel([toolCallResult("propose_goal", { targetWeightKg: 76, deadline: "2026-02-26" })]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createAgent({ ...base, model, now: () => clock }).runTurn("ponme un objetivo")).rejects.toThrow();
    expect(base.goals.get(1)?.status).toBe("replaced");
  });

  it("routes a diet request to the dietitian and relays its answer", async () => {
    const model = scriptedModel([
      toolCallResult("ask_dietitian", { request: "Dieta semanal para la fase activa" }),
      textResult("Tu dietista ha preparado la dieta: 2162 kcal. ¿La activo?"),
    ]);
    const reply = await createAgent({ ...base, model }).runTurn("hazme la dieta");
    expect(dietitianRequests).toEqual(["Dieta semanal para la fase activa"]);
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain("Borrador de dieta listo");
    expect(reply).toEqual({ text: expect.stringMatching(/¿La activo\?/), speaker: "dietitian" });
  });

  it("answers as the manager when the dietitian could not answer", async () => {
    const model = scriptedModel([toolCallResult("ask_dietitian", { request: "Dieta" }), textResult("El dietista no está disponible.")]);
    const reply = await createAgent({ ...base, model, dietitian: { ask: async () => Promise.reject(new Error("x")) } }).runTurn("dieta");
    expect(reply.speaker).toBe("manager");
  });

  it("only activates the diet after the user confirms it in a later turn", async () => {
    let clock = new Date("2026-01-15T12:00:00Z");
    const deps = { ...base, now: () => clock };
    const first = scriptedModel([
      toolCallResult("ask_dietitian", { request: "Dieta" }),
      toolCallResult("activate_plan", { planId: 1 }),
      textResult("¿La activo?"),
    ]);
    const proposed = await createAgent({ ...deps, model: first }).runTurn("hazme la dieta");
    expect(base.plans.getActive("diet")).toBeNull();
    expect(proposed.activatedPlanIds).toBeUndefined();

    clock = new Date("2026-01-15T12:05:00Z");
    const second = scriptedModel([toolCallResult("activate_plan", { planId: 1 }), textResult("Activada.")]);
    const activated = await createAgent({ ...deps, model: second }).runTurn("Sí, actívala");
    expect(base.plans.getActive("diet")?.id).toBe(1);
    // The turn reports, from code, the plans it activated: their PDF goes with the reply.
    expect(activated).toEqual({ text: "Activada.", speaker: "manager", activatedPlanIds: [1] });
    expect(systemPromptOf(second, 0)).toMatch(/Borrador de dieta pendiente.*plan 1/);
  });

  it("shows the active diet in the context", async () => {
    const { id } = base.plans.saveDraft("diet", SAFE_DIET, "x");
    base.plans.activate(id);
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Dieta activa: versión 1.*2162 kcal/);
  });

  it("says in the context whether the interview is complete and what is missing", async () => {
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Entrevista pendiente: falta datos del perfil: goal.*fases del objetivo/s);
  });

  it("marks a generic diet in the context", async () => {
    const { id } = base.plans.saveDraft("diet", { ...SAFE_DIET, phase: "Genérica", generic: true }, "x");
    base.plans.activate(id);
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Dieta activa: versión 1.*genérica/);
  });

  it("archives the diet drafts of a turn that fails", async () => {
    const model = scriptedModel([toolCallResult("ask_dietitian", { request: "Dieta" })]);
    const original = model.doGenerate;
    let calls = 0;
    model.doGenerate = async (options) => {
      calls += 1;
      if (calls === 2) throw new Error("provider down");
      return original.call(model, options);
    };
    await expect(createAgent({ ...base, model }).runTurn("dieta")).rejects.toThrow();
    expect(base.plans.get(1)?.status).toBe("archived");
  });

  it("stops at maxSteps and answers with a fallback when the model never finished", async () => {
    const model = scriptedModel([
      toolCallResult("get_profile", {}),
      toolCallResult("get_profile", {}),
      toolCallResult("get_profile", {}),
    ]);
    const reply = await createAgent({ ...base, model, maxSteps: 2 }).runTurn("hola");
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(reply.text).toBe(INCOMPLETE_TURN_REPLY);
  });

  it("sends the fixed instructions marked for the prompt cache and the per-turn context after them", async () => {
    const model = scriptedModel([textResult("hola")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const [fixed, perTurn, ...rest] = systemMessagesOf(model, 0);
    expect(rest).toEqual([]);
    expect(fixed?.providerOptions).toEqual({ anthropic: { cacheControl: { type: "ephemeral" } } });
    expect(fixed?.content).not.toContain("Fecha y hora");
    expect(perTurn?.providerOptions).toBeUndefined();
    expect(perTurn?.content).toContain("Fecha y hora");
    expect(perTurn?.content).toContain("Perfil del usuario");
  });

  it("retires a diet outside the healthy ranges before anything else, and tells the manager why", async () => {
    const unsafe = {
      targets: { targetKcal: 1500 },
      phase: "Definición",
      energy: "deficit",
      tdee: 2500,
      settings: { energyPct: 40, proteinGPerKg: 2, fatPctOfCalories: 25 },
    };
    base.plans.activate(base.plans.saveDraft("diet", unsafe, "Dieta antigua").id);
    const model = scriptedModel([textResult("Te he quitado la dieta.")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(base.plans.getActive("diet")).toBeNull();
    const system = systemPromptOf(model, 0);
    expect(system).toContain("Aviso de seguridad");
    expect(system).toContain("Déficit calórico: 40 % está fuera del rango saludable (10–25 %)");
    expect(system).toContain("Sin dieta activa.");
  });

  it("gives no safety notice when every diet is inside the ranges", async () => {
    const model = scriptedModel([textResult("Hola")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).not.toContain("Aviso de seguridad");
  });

  it("logs the tokens read from and written to the prompt cache", async () => {
    const model = scriptedModel([textResult("hola", { input: 3000, output: 20, cacheRead: 2500, cacheWrite: 0 })]);
    await createAgent({ ...base, model }).runTurn("hola");
    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "turn_completed");
    expect(entry).toMatchObject({ inputTokens: 3000, cacheReadTokens: 2500, cacheWriteTokens: 0 });
  });

  it("logs steps, tokens and tool names without any message text", async () => {
    const model = scriptedModel([
      toolCallResult("update_profile", { goal: "texto-privado" }),
      textResult("respuesta-privada"),
    ]);
    await createAgent({ ...base, model }).runTurn("mensaje-privado");

    const entry = lines.map((l) => JSON.parse(l)).find((e) => e.msg === "turn_completed");
    expect(entry).toMatchObject({ steps: 2, inputTokens: 200, outputTokens: 30, tools: ["update_profile"] });
    const all = lines.join("");
    for (const secret of ["texto-privado", "respuesta-privada", "mensaje-privado"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("stores nothing when the model call fails", async () => {
    const model = scriptedModel([]);
    model.doGenerate = async () => {
      throw new Error("boom");
    };
    await expect(createAgent({ ...base, model }).runTurn("hola")).rejects.toThrow();
    expect(base.messages.unsummarized()).toEqual([]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { createAgent, INCOMPLETE_TURN_REPLY, type AgentDeps } from "../agent.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

let lines: string[];
let base: Omit<AgentDeps, "model">;

beforeEach(() => {
  const db = openDatabase(":memory:");
  lines = [];
  base = {
    profiles: new ProfileRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    goalPhases: new GoalPhasesRepo(db, USER_ID),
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

    expect(reply).toBe("Apuntado. ¿Qué días puedes entrenar?");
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
        { name: "FASE-UNO", focus: "Perder grasa" },
        { name: "FASE-DOS", focus: "Ganar músculo" },
      ],
      activePhase: 1,
    });
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    const system = systemPromptOf(model, 0);
    expect(system).toContain("OBJETIVO-FINAL");
    expect(system).toMatch(/FASE-DOS.*\(activa\)/);
    expect(system).not.toMatch(/FASE-UNO.*\(activa\)/);
  });

  it("asks for phases when none are set", async () => {
    const model = scriptedModel([textResult("ok")]);
    await createAgent({ ...base, model }).runTurn("hola");
    expect(systemPromptOf(model, 0)).toMatch(/Sin fases/);
  });

  it("stops at maxSteps and answers with a fallback when the model never finished", async () => {
    const model = scriptedModel([
      toolCallResult("get_profile", {}),
      toolCallResult("get_profile", {}),
      toolCallResult("get_profile", {}),
    ]);
    const reply = await createAgent({ ...base, model, maxSteps: 2 }).runTurn("hola");
    expect(model.doGenerateCalls).toHaveLength(2);
    expect(reply).toBe(INCOMPLETE_TURN_REPLY);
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

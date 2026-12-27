import type { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scriptedModel, systemPromptOf, textResult, toolCallResult } from "../../../../tests/helpers/mock-model.ts";
import { specialistChatDeps } from "../../../../tests/helpers/specialist-chat.ts";
import { createDietitian, DIETITIAN_READ_TOOLS, loadDietitianKnowledge } from "../../dietitian/agent.ts";
import { createDietitianChat } from "../../dietitian/chat.ts";
import { dietFixture, mixRef, weekOf } from "../../dietitian/tests/fixtures.ts";
import { createTrainer, loadTrainerKnowledge, TRAINER_READ_TOOLS } from "../../trainer/agent.ts";
import { createTrainerChat } from "../../trainer/chat.ts";
import { routine, trainerFixture, USER_ID } from "../../trainer/tests/fixtures.ts";
import type { ConsultAnswer } from "../consult.ts";

const knowledgeDir = fileURLToPath(new URL("../../../../knowledge", import.meta.url));
const webSearch = { search: async () => ({ ok: true as const, results: [] }) };
const names = (model: ReturnType<typeof scriptedModel>, call = 0) => (model.doGenerateCalls[call]?.tools ?? []).map((t) => t.name).sort();

/** Everything stored, to prove that nothing was written. */
function dump(db: DatabaseSync): string {
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => String(row.name));
  return JSON.stringify(tables.map((table) => [table, db.prepare(`SELECT * FROM "${table}"`).all()]));
}

describe("a consulted specialist only reads", () => {
  it("the dietitian: neither has the tools that write nor can call them", async () => {
    const { db, deps } = dietFixture();
    const model = scriptedModel([
      toolCallResult("log_meal", { description: "Mezcla", mealType: "dinner", items: [{ food: mixRef, grams: 200 }], origin: "text", confidence: "high" }),
      toolCallResult("save_plan", { plan: weekOf(1000), reason: "x" }),
      toolCallResult("add_food", { name: "Pan", origin: "user", per100g: { kcal: 250, proteinG: 9, carbsG: 47, fatG: 3 } }),
      toolCallResult("save_price", { food: mixRef, priceEur: 1, amount: 1, unit: "kg" }),
      textResult("Cena arroz con huevo."),
    ]);
    const before = dump(db);
    const adviser = createDietitian({ ...deps, webSearch, model, readOnly: true, knowledge: loadDietitianKnowledge(knowledgeDir, "consult"), maxSteps: 10 });
    expect((await adviser.ask("Mañana hace pierna, ¿qué cena?")).reply).toBe("Cena arroz con huevo.");
    expect(dump(db)).toBe(before);
    expect(names(model)).toEqual([...DIETITIAN_READ_TOOLS].sort());
  });

  it("the trainer: neither has the tools that write nor can call them", async () => {
    const { db, deps } = trainerFixture();
    const model = scriptedModel([
      toolCallResult("log_activity", { type: "Judo", durationMin: 60, intensity: "high" }),
      toolCallResult("log_workout", { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] }),
      toolCallResult("save_plan", { plan: routine(), reason: "x", goal: "strength", availableEquipment: ["gym"] }),
      textResult("Mañana toca pierna."),
    ]);
    const before = dump(db);
    const adviser = createTrainer({ ...deps, webSearch, model, readOnly: true, knowledge: loadTrainerKnowledge(knowledgeDir, "consult"), maxSteps: 10 });
    expect((await adviser.ask("¿Qué entrena mañana?")).reply).toBe("Mañana toca pierna.");
    expect(dump(db)).toBe(before);
    expect(names(model)).toEqual([...TRAINER_READ_TOOLS].sort());
  });

  it("knows that it talks to a colleague, without its voice nor the manager in between", () => {
    for (const knowledge of [loadDietitianKnowledge(knowledgeDir, "consult"), loadTrainerKnowledge(knowledgeDir, "consult")]) {
      expect(knowledge.prompt).toContain("Te consulta otro especialista");
      expect(knowledge.prompt).not.toMatch(/Te escribe el manager|Este es tu propio chat/);
    }
    expect(loadTrainerKnowledge(knowledgeDir, "consult").role).toBe(loadTrainerKnowledge(knowledgeDir).role);
  });
});

describe.each(["trainer", "dietitian"] as const)("a consultation from the %s's chat", (chat) => {
  const consult = chat === "trainer" ? "consult_dietitian" : "consult_trainer";
  const ask = (question = "Mañana hace pierna, ¿qué cena?") => toolCallResult(consult, { question });

  function setup(model: ReturnType<typeof scriptedModel>, answer: () => Promise<ConsultAnswer>) {
    const asked: string[] = [];
    const adviser = { ask: async (request: string) => (asked.push(request), answer()) };
    const own = chat === "trainer" ? trainerFixture() : dietFixture();
    const opts = { model, logger: own.deps.logger, now: own.deps.now };
    const agent =
      chat === "trainer"
        ? createTrainerChat({ ...trainerFixture().deps, ...specialistChatDeps("trainer", own.db, USER_ID, opts), dietitian: adviser })
        : createDietitianChat({ ...dietFixture().deps, ...specialistChatDeps("dietitian", own.db, USER_ID, opts), trainer: adviser });
    return { agent, asked, lines: own.lines };
  }
  const lastPrompt = (model: ReturnType<typeof scriptedModel>) => JSON.stringify(model.doGenerateCalls.at(-1)?.prompt);

  it("brings the colleague's answer to the one who answers, with its sources", async () => {
    const model = scriptedModel([ask(), textResult("La cena es cosa suya: 80 g de arroz.")]);
    const url = "https://example.com/cena";
    const { agent, asked } = setup(model, async () => ({ reply: "80 g de arroz.", webSources: { kind: "consulted", urls: [url] } }));
    const { text } = await agent.runTurn("mañana hago pierna, ¿qué ceno?");
    expect(asked).toEqual(["Mañana hace pierna, ¿qué cena?"]);
    expect(lastPrompt(model)).toContain("80 g de arroz.");
    expect(text).toContain("La cena es cosa suya");
    expect(text).toContain(url);
    expect(systemPromptOf(model, 0)).not.toContain("80 g de arroz");
  });

  it("there is no second one in the same message, but there is in the next", async () => {
    const model = scriptedModel([ask(), ask("¿Y de postre?"), textResult("Arroz."), ask("¿Y el domingo?"), textResult("Pasta.")]);
    const { agent, asked } = setup(model, async () => ({ reply: "Arroz." }));
    await agent.runTurn("¿qué ceno?");
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(model.doGenerateCalls[2]?.prompt)).toContain("Ya has hecho la consulta de este mensaje");
    await agent.runTurn("¿y el domingo?");
    expect(asked).toEqual(["Mañana hace pierna, ¿qué cena?", "¿Y el domingo?"]);
  });

  it("nor two at once in the same step", async () => {
    const first = ask();
    const model = scriptedModel([{ ...first, content: [...first.content, ...ask("¿Y de postre?").content] }, textResult("Arroz.")]);
    const { agent, asked } = setup(model, async () => ({ reply: "Arroz." }));
    await agent.runTurn("¿qué ceno?");
    expect(asked).toHaveLength(1);
  });

  it("its failure does not take the answer down, nor is it tried again", async () => {
    const model = scriptedModel([ask(), ask(), textResult("Eso no lo sé ahora, pero duerme bien.")]);
    const { agent, asked } = setup(model, async () => Promise.reject(new Error("sin red")));
    expect((await agent.runTurn("¿qué ceno?")).text).toBe("Eso no lo sé ahora, pero duerme bien.");
    expect(asked).toHaveLength(1);
    expect(JSON.stringify(model.doGenerateCalls[1]?.prompt)).toContain("no ha podido responder");
  });

  it("an empty question does not spend it", async () => {
    const { agent, asked } = setup(scriptedModel([ask(" "), ask(), textResult("Arroz.")]), async () => ({ reply: "Arroz." }));
    await agent.runTurn("¿qué ceno?");
    expect(asked).toHaveLength(1);
  });
});

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildInstructions, buildMessages, loadKnowledge } from "../../src/agent/context.ts";
import type { StoredMessage } from "../../src/storage/repos/message-repo.ts";

function knowledgeDir(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "knowledge-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

const now = new Date("2026-01-15T12:00:00Z");

describe("loadKnowledge", () => {
  it("reads the persona and both criteria files", () => {
    const dir = knowledgeDir({
      "persona.md": "PERSONA",
      "criterios-nutricion.md": "NUTRI",
      "criterios-entrenamiento.md": "ENTRENO",
    });
    expect(loadKnowledge(dir)).toEqual({
      persona: "PERSONA",
      nutritionCriteria: "NUTRI",
      trainingCriteria: "ENTRENO",
    });
  });

  it("works without the criteria files, which stay out of git", () => {
    expect(loadKnowledge(knowledgeDir({ "persona.md": "PERSONA" }))).toEqual({
      persona: "PERSONA",
      nutritionCriteria: null,
      trainingCriteria: null,
    });
  });

  it("fails when the persona is missing", () => {
    expect(() => loadKnowledge(knowledgeDir({}))).toThrow(/persona\.md/);
  });

  it("ignores the .example templates", () => {
    const dir = knowledgeDir({ "persona.md": "P", "criterios-nutricion.example.md": "PLANTILLA" });
    expect(loadKnowledge(dir).nutritionCriteria).toBeNull();
  });
});

describe("buildInstructions", () => {
  const knowledge = { persona: "PERSONA", nutritionCriteria: "NUTRI", trainingCriteria: null };

  it("follows the spec order: persona and criteria, profile and plan, summary", () => {
    const text = buildInstructions({
      knowledge,
      profile: { goal: "Ganar fuerza" },
      summary: "RESUMEN",
      now,
      timezone: "Europe/Madrid",
    });
    const order = ["PERSONA", "NUTRI", "Ganar fuerza", "Sin plan activo", "RESUMEN"].map((s) =>
      text.indexOf(s),
    );
    expect(order.every((index) => index >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("tells the model the onboarding is pending when there is no profile", () => {
    const text = buildInstructions({ knowledge, profile: null, summary: null, now, timezone: "Europe/Madrid" });
    expect(text).toMatch(/sin perfil/i);
    expect(text).toContain("goal");
  });

  it("lists the fields still missing from a partial profile", () => {
    const text = buildInstructions({
      knowledge,
      profile: { goal: "x" },
      summary: null,
      now,
      timezone: "Europe/Madrid",
    });
    expect(text).toMatch(/Faltan: .*birthDate/);
  });

  it("states the current date and time in Madrid", () => {
    const text = buildInstructions({ knowledge, profile: null, summary: null, now, timezone: "Europe/Madrid" });
    expect(text).toContain("13:00");
    expect(text).toMatch(/15 de enero de 2026/);
  });
});

describe("buildMessages", () => {
  it("appends the incoming text as a user message after the history", () => {
    const history: StoredMessage[] = [
      { id: 1, role: "user", message: { role: "user", content: "hola" }, createdAt: "", tokens: null },
      { id: 2, role: "assistant", message: { role: "assistant", content: "¿Objetivo?" }, createdAt: "", tokens: null },
    ];
    expect(buildMessages(history, "Ganar fuerza")).toEqual([
      { role: "user", content: "hola" },
      { role: "assistant", content: "¿Objetivo?" },
      { role: "user", content: "Ganar fuerza" },
    ]);
  });
});

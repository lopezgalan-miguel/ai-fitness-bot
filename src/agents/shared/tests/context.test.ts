import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  buildInstructions,
  buildMessages,
  loadAgentKnowledge,
  profileSection,
} from "../context.ts";
import type { StoredMessage } from "../../../storage/repos/message-repo.ts";

function dirWith(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "knowledge-"));
  for (const [name, content] of Object.entries(files)) writeFileSync(join(dir, name), content);
  return dir;
}

const now = new Date("2026-01-15T12:00:00Z");

describe("loadAgentKnowledge", () => {
  it("reads the persona, the agent prompt and its criteria file", () => {
    const knowledgeDir = dirWith({ "persona.md": "PERSONA", "criterios-nutricion.md": "NUTRI" });
    const promptPath = join(dirWith({ "prompt.md": "PROMPT" }), "prompt.md");
    expect(
      loadAgentKnowledge({ knowledgeDir, promptPath, criteriaFile: "criterios-nutricion.md" }),
    ).toEqual({ persona: "PERSONA", role: null, prompt: "PROMPT", criteria: "NUTRI" });
  });

  it("reads a specialist's role file and puts it between the persona and the prompt", () => {
    const knowledgeDir = dirWith({ "persona.md": "PERSONA", "dietista.md": "ROL" });
    const promptPath = join(dirWith({ "prompt.md": "PROMPT" }), "prompt.md");
    const knowledge = loadAgentKnowledge({ knowledgeDir, promptPath, roleFile: "dietista.md" });
    expect(knowledge.role).toBe("ROL");
    const text = joined(buildInstructions({ knowledge, sections: [], now, timezone: "Europe/Madrid" }));
    expect(text.indexOf("PERSONA")).toBeLessThan(text.indexOf("ROL"));
    expect(text.indexOf("ROL")).toBeLessThan(text.indexOf("PROMPT"));
  });

  it("works without a criteria file, which stays out of git", () => {
    const knowledgeDir = dirWith({ "persona.md": "PERSONA" });
    const promptPath = join(dirWith({ "prompt.md": "PROMPT" }), "prompt.md");
    expect(
      loadAgentKnowledge({ knowledgeDir, promptPath, criteriaFile: "criterios-nutricion.md" }).criteria,
    ).toBeNull();
    expect(loadAgentKnowledge({ knowledgeDir, promptPath }).criteria).toBeNull();
  });

  it("fails when the persona or the prompt is missing", () => {
    const promptPath = join(dirWith({ "prompt.md": "P" }), "prompt.md");
    expect(() => loadAgentKnowledge({ knowledgeDir: dirWith({}), promptPath })).toThrow(/persona\.md/);
    expect(() =>
      loadAgentKnowledge({ knowledgeDir: dirWith({ "persona.md": "P" }), promptPath: "/nope/prompt.md" }),
    ).toThrow(/prompt\.md/);
  });

  it("ignores the .example templates", () => {
    const knowledgeDir = dirWith({ "persona.md": "P", "criterios-nutricion.example.md": "PLANTILLA" });
    const promptPath = join(dirWith({ "prompt.md": "P" }), "prompt.md");
    expect(
      loadAgentKnowledge({ knowledgeDir, promptPath, criteriaFile: "criterios-nutricion.md" }).criteria,
    ).toBeNull();
  });
});

const joined = ({ stable, dynamic }: { stable: string; dynamic: string }) => `${stable}\n\n${dynamic}`;

describe("buildInstructions", () => {
  const knowledge = { persona: "PERSONA", prompt: "PROMPT", criteria: "CRITERIOS" };

  it("puts persona, prompt and criteria first, then the given sections, then the date", () => {
    const text = joined(buildInstructions({
      knowledge,
      sections: [
        { title: "Perfil", body: "PERFIL" },
        { title: "Resumen", body: "RESUMEN" },
      ],
      now,
      timezone: "Europe/Madrid",
    }));
    const order = ["PERSONA", "PROMPT", "CRITERIOS", "PERFIL", "RESUMEN", "Fecha y hora"].map((s) =>
      text.indexOf(s),
    );
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it("leaves out the criteria section when the agent has none", () => {
    const text = joined(buildInstructions({
      knowledge: { ...knowledge, criteria: null },
      sections: [],
      now,
      timezone: "Europe/Madrid",
    }));
    expect(text).not.toMatch(/Criterios/);
  });

  it("states the current date and time in Madrid", () => {
    const text = joined(buildInstructions({ knowledge, sections: [], now, timezone: "Europe/Madrid" }));
    expect(text).toContain("13:00");
    expect(text).toMatch(/15 de enero de 2026/);
  });

  it("keeps what never changes apart from what changes every turn, so the provider can cache it", () => {
    const withRole = { ...knowledge, role: "VOZ" };
    const first = buildInstructions({ knowledge: withRole, sections: [{ title: "Perfil", body: "PERFIL-1" }], now, timezone: "Europe/Madrid" });
    const later = buildInstructions({
      knowledge: withRole,
      sections: [{ title: "Perfil", body: "PERFIL-2" }],
      now: new Date(now.getTime() + 61_000),
      timezone: "Europe/Madrid",
    });
    for (const part of ["PERSONA", "VOZ", "PROMPT", "CRITERIOS"]) expect(first.stable).toContain(part);
    for (const part of ["PERFIL", "Fecha y hora"]) expect(first.stable).not.toContain(part);
    expect(first.dynamic).toContain("PERFIL-1");
    expect(first.dynamic).toContain("Fecha y hora");
    expect(later.stable).toBe(first.stable);
    expect(later.dynamic).not.toBe(first.dynamic);
  });
});

describe("profileSection", () => {
  it("tells the model the onboarding is pending when there is no profile", () => {
    const body = profileSection(null).body;
    expect(body).toMatch(/sin perfil/i);
    expect(body).toContain("goal");
  });

  it("lists the fields still missing from a partial profile", () => {
    expect(profileSection({ goal: "Ganar fuerza" }).body).toMatch(/Ganar fuerza[\s\S]*Faltan: .*birthDate/);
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

  it("drops the reasoning of earlier turns: its signature is bound to that turn's system prompt", () => {
    const signed = { type: "reasoning" as const, text: "", providerOptions: { anthropic: { signature: "sig" } } };
    const history: StoredMessage[] = [
      { id: 1, role: "user", message: { role: "user", content: "/start" }, createdAt: "", tokens: null },
      {
        id: 2,
        role: "assistant",
        message: { role: "assistant", content: [signed, { type: "text", text: "¿Objetivo?" }] },
        createdAt: "",
        tokens: null,
      },
      {
        id: 3,
        role: "assistant",
        message: { role: "assistant", content: [signed] },
        createdAt: "",
        tokens: null,
      },
    ];
    expect(buildMessages(history, "Ganar fuerza")).toEqual([
      { role: "user", content: "/start" },
      { role: "assistant", content: [{ type: "text", text: "¿Objetivo?" }] },
      { role: "user", content: "Ganar fuerza" },
    ]);
  });
});

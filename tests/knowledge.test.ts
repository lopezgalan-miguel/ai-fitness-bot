import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadDietitianKnowledge } from "../src/agents/dietitian/agent.ts";
import { loadPhysioKnowledge } from "../src/agents/physio/agent.ts";
import { loadTrainerKnowledge } from "../src/agents/trainer/agent.ts";
import { MOVEMENT_PATTERNS, MUSCLE_GROUPS } from "../src/domain/training.ts";

const knowledgeDir = fileURLToPath(new URL("../knowledge", import.meta.url));

describe("the specialists' professional criteria", () => {
  it.each([
    ["dietitian", loadDietitianKnowledge],
    ["trainer", loadTrainerKnowledge],
    ["physio", loadPhysioKnowledge],
  ])("come with the %s, with their sources and no empty section", (_name, load) => {
    const { criteria } = load(knowledgeDir);
    expect(criteria).toMatch(/^# Criterios de /);
    const sections = criteria!.split(/^## /m).slice(1);
    for (const section of sections) expect(section.split("\n").slice(1).join("").trim()).not.toBe("");
    expect(sections.at(-1)).toMatch(/^Fuentes\n/);
    expect(sections.at(-1)).toMatch(/https:\/\//);
  });

  it("restrict an injury only with values of the closed lists", () => {
    const text = readFileSync(`${knowledgeDir}/criterios-fisioterapia.md`, "utf8");
    const named = [...text.matchAll(/`([a-z_]+)`/g)].map((match) => match[1]);
    expect(named.length).toBeGreaterThan(5);
    expect([...MOVEMENT_PATTERNS, ...MUSCLE_GROUPS]).toEqual(expect.arrayContaining(named));
  });
});

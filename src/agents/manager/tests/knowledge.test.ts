import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadDietitianKnowledge } from "../../dietitian/agent.ts";
import { loadManagerKnowledge } from "../agent.ts";

const knowledgeDir = new URL("../../../../knowledge", import.meta.url).pathname;
const voice = readFileSync(`${knowledgeDir}/manager.md`, "utf8").trim();

describe("the manager's voice", () => {
  it("goes into the manager's instructions, from knowledge/manager.md", () => {
    expect(loadManagerKnowledge(knowledgeDir).role).toBe(voice);
  });

  it("does not reach the specialists, who write for the manager and not for the user", () => {
    const dietitian = loadDietitianKnowledge(knowledgeDir);
    expect([dietitian.persona, dietitian.role, dietitian.prompt].join("\n")).not.toContain(voice.slice(0, 200));
  });
});

describe("the manager's prompt", () => {
  const { prompt } = loadManagerKnowledge(knowledgeDir);

  it("tells the manager how to use the trainer and the physio", () => {
    for (const tool of ["ask_trainer", "ask_physio", "confirm_injury_restrictions", "activate_plan"]) expect(prompt).toContain(tool);
    expect(prompt).not.toMatch(/(entrenador|fisioterapeuta)[^.]*lleg/);
  });

  it("sends any injury to the physio before asking the trainer for a routine, so the routine is checked against it", () => {
    expect(prompt).toMatch(/Lesiones o molestias que cuento en el formulario/);
    expect(prompt).toMatch(/primero.*`ask_physio`.*después.*`ask_trainer`/s);
  });

  it("presents the exercises with a caution of the physio's review with their asterisk and note, and a professional", () => {
    expect(prompt).toMatch(/### Revisión del fisioterapeuta/);
    expect(prompt).toMatch(/asterisco/);
    expect(prompt).toMatch(/«Cuidado/);
    expect(prompt).toMatch(/consultar a un profesional/);
    // The review is code's: the manager never asks the physio to review a routine.
    expect(prompt).toMatch(/no se lo pidas con `ask_physio`/i);
  });

  it("keeps a routine for its duration, offers a new one once it is over, and puts no figures of its own", () => {
    expect(prompt).toMatch(/ha cumplido su duración/);
    expect(prompt).toMatch(/variación pequeña/);
    expect(prompt).toMatch(/capricho/);
    expect(prompt).not.toMatch(/\d+\s*(–|-|a|y)?\s*\d*\s*semanas/);
  });

  it("asks to pass on the routine day of a workout when it is known", () => {
    expect(prompt).toMatch(/día de la rutina/i);
  });

  it("goes back to the physio during the onboarding only when the user's answer changes something", () => {
    expect(prompt).toMatch(/una sola vez/);
    expect(prompt).toMatch(/solo si[^.]*(señal de alarma|cambia)/i);
    expect(prompt).toMatch(/no llames a `ask_physio`/i);
  });

  it("writes a reply signed by a specialist in its first person, never «el entrenador sugiere»", () => {
    expect(prompt).toMatch(/primera persona/);
    expect(prompt).toContain("«el entrenador sugiere»");
  });
});

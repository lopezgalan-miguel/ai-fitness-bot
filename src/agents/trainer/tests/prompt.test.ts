import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const prompt = readFileSync(new URL("../prompt.md", import.meta.url), "utf8");

describe("the trainer's prompt", () => {
  it("does not save a routine while an injury the physio has not registered is mentioned", () => {
    expect(prompt).toMatch(/no está en «Lesiones activas»/);
    expect(prompt).toMatch(/no guardes la rutina/i);
  });

  it("designs the first draft around the injuries, not only around their restrictions, so the physio has nothing to flag", () => {
    expect(prompt).toMatch(/desde el primer borrador/);
    expect(prompt).toMatch(/no esperes a la revisión del fisioterapeuta/i);
  });

  it("sets the duration inside the range of the criteria and, before the minimum, only makes small variations", () => {
    expect(prompt).toContain("durationWeeks");
    expect(prompt).toMatch(/variación pequeña/);
    expect(prompt).toMatch(/capricho/);
    for (const exception of [/lesión activa/, /fase/, /genérica/]) expect(prompt).toMatch(exception);
    // The figures come from the criteria in the context, never from the prompt.
    expect(prompt).not.toMatch(/\d+\s*(–|-|a|y)?\s*\d*\s*semanas/);
  });

  it("speaks of itself in the first person, never as «el entrenador»", () => {
    expect(prompt).toMatch(/primera persona/);
    expect(prompt).toMatch(/nunca[^.]*«el entrenador/i);
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const prompt = readFileSync(new URL("../prompt.md", import.meta.url), "utf8");

describe("the trainer's prompt", () => {
  it("does not save a routine while an injury the physio has not registered is mentioned", () => {
    expect(prompt).toMatch(/no está en «Lesiones activas»/);
    expect(prompt).toMatch(/no guardes la rutina/i);
  });
});

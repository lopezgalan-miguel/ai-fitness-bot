import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const prompt = readFileSync(new URL("../prompt.md", import.meta.url), "utf8");

describe("the physio's prompt", () => {
  it("flags an exercise in a routine only when it is necessary, never as a preference", () => {
    expect(prompt).toMatch(/solo si es necesario/i);
    expect(prompt).toMatch(/en caso de duda, no/i);
    expect(prompt).toMatch(/preferencia/);
  });
});

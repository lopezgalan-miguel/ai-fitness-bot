import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkInRange, loadCriteria } from "../../src/domain/criteria.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";

function file(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "criteria-")), "criteria.json");
  writeFileSync(path, content);
  return path;
}

describe("loadCriteria", () => {
  it("loads valid criteria", () => {
    const path = file(JSON.stringify(TEST_CRITERIA));
    expect(loadCriteria(path)).toEqual({ ok: true, criteria: TEST_CRITERIA });
  });

  it("reports a missing file", () => {
    expect(loadCriteria("/nonexistent/criteria.json")).toMatchObject({ ok: false, reason: "missing" });
  });

  it("reports invalid JSON and values out of range", () => {
    expect(loadCriteria(file("{"))).toMatchObject({ ok: false, reason: "invalid" });
    const zero = { ...TEST_CRITERIA.goals, weeklyWeightLossPct: { min: 0, default: 0.5, max: 1 } };
    expect(loadCriteria(file(JSON.stringify({ ...TEST_CRITERIA, goals: zero })))).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("rejects a range whose default is not between its minimum and its maximum, and names it", () => {
    const nutrition = { ...TEST_CRITERIA.nutrition, proteinGPerKg: { min: 1.6, default: 2.6, max: 2.4 } };
    const result = loadCriteria(file(JSON.stringify({ ...TEST_CRITERIA, nutrition })));
    expect(result).toMatchObject({ ok: false, reason: "invalid" });
    expect(result.ok ? "" : result.detail).toContain("nutrition.proteinGPerKg");
  });

  it("rejects a criterion written as a single number: each one is a range", () => {
    const nutrition = { ...TEST_CRITERIA.nutrition, calorieDeficitPct: 20 };
    expect(loadCriteria(file(JSON.stringify({ ...TEST_CRITERIA, nutrition })))).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("loads criteria written before the trainer arrived, without training values: nutrition keeps working", () => {
    const { training: _training, ...old } = TEST_CRITERIA;
    const result = loadCriteria(file(JSON.stringify(old)));
    expect(result).toMatchObject({ ok: true, criteria: { nutrition: TEST_CRITERIA.nutrition } });
    expect(result.ok ? result.criteria.training : "x").toBeUndefined();
  });

  it("rejects training values out of their limits", () => {
    const withTraining = (training: unknown) => loadCriteria(file(JSON.stringify({ ...TEST_CRITERIA, training })));
    const { weeklySetsPerMuscleGroup, progression } = TEST_CRITERIA.training!;
    expect(withTraining({ weeklySetsPerMuscleGroup: { min: 6, default: 12, max: 80 }, progression })).toMatchObject({ ok: false });
    expect(withTraining({ weeklySetsPerMuscleGroup, progression: { ...progression, lowerBodyIncrementKg: 0 } })).toMatchObject({ ok: false });
    const inverted = loadCriteria(
      file(JSON.stringify({ ...TEST_CRITERIA, training: { weeklySetsPerMuscleGroup, progression: { ...progression, defaultRepRange: { min: 12, max: 8 } } } })),
    );
    expect(inverted).toMatchObject({ ok: false });
    expect(inverted.ok ? "" : inverted.detail).toContain("training.progression.defaultRepRange");
  });

  it("rejects the shipped template, whose values are empty on purpose", () => {
    const template = new URL("../../config/criteria.example.json", import.meta.url);
    readFileSync(template); // the template exists
    expect(loadCriteria(template.pathname)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("has the shape of the schema: filling every empty value makes it load, notes included", () => {
    const template = readFileSync(new URL("../../config/criteria.example.json", import.meta.url), "utf8");
    const sample: Record<string, number> = { max: 3, default: 2, obesityBmi: 30, overweightBmi: 25, minTargetBmi: 18.5, M: 25, F: 25 };
    const filled = JSON.parse(template, (key, value) => (value === null ? (sample[key] ?? 1) : value));
    expect(loadCriteria(file(JSON.stringify(filled)))).toMatchObject({ ok: true });
  });
});

describe("checkInRange", () => {
  const range = { min: 1.6, default: 2, max: 2.4 };

  it("accepts the limits themselves and anything between them", () => {
    for (const value of [1.6, 2, 2.4]) expect(checkInRange("Proteína", value, range, "g/kg")).toBeNull();
  });

  it("rejects a value outside the range and says which range it is", () => {
    expect(checkInRange("Proteína", 2.5, range, "g/kg")).toBe("Proteína: 2.5 g/kg está fuera del rango saludable (1.6–2.4 g/kg).");
    expect(checkInRange("Proteína", 1.5, range, "g/kg")).toMatch(/fuera del rango saludable/);
  });
});

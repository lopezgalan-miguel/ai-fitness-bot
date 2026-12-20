import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCriteria } from "../../src/domain/criteria.ts";

function file(content: string): string {
  const path = join(mkdtempSync(join(tmpdir(), "criteria-")), "criteria.json");
  writeFileSync(path, content);
  return path;
}

describe("loadCriteria", () => {
  it("loads valid criteria", () => {
    const path = file(JSON.stringify({ goals: { maxWeeklyWeightLossPct: 1, maxWeeklyWeightGainPct: 0.5 } }));
    expect(loadCriteria(path)).toEqual({
      ok: true,
      criteria: { goals: { maxWeeklyWeightLossPct: 1, maxWeeklyWeightGainPct: 0.5 } },
    });
  });

  it("reports a missing file", () => {
    expect(loadCriteria("/nonexistent/criteria.json")).toMatchObject({ ok: false, reason: "missing" });
  });

  it("reports invalid JSON and values out of range", () => {
    expect(loadCriteria(file("{"))).toMatchObject({ ok: false, reason: "invalid" });
    const path = file(JSON.stringify({ goals: { maxWeeklyWeightLossPct: 0, maxWeeklyWeightGainPct: 0.5 } }));
    expect(loadCriteria(path)).toMatchObject({ ok: false, reason: "invalid" });
  });

  it("rejects the shipped template, whose values are empty on purpose", () => {
    const template = new URL("../../config/criteria.example.json", import.meta.url);
    readFileSync(template); // the template exists
    expect(loadCriteria(template.pathname)).toMatchObject({ ok: false, reason: "invalid" });
  });
});

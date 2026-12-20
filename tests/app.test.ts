import { describe, expect, it } from "vitest";
import { reportCriteria } from "../src/app.ts";
import { createLogger } from "../src/logger.ts";
import { TEST_CRITERIA } from "./helpers/criteria.ts";

function logged() {
  const lines: string[] = [];
  return { logger: createLogger("info", (line) => lines.push(line)), entries: () => lines.map((l) => JSON.parse(l)) };
}

describe("reportCriteria", () => {
  it("uses valid criteria without warnings", () => {
    const { logger, entries } = logged();
    expect(reportCriteria({ ok: true, criteria: TEST_CRITERIA }, logger)).toBe(TEST_CRITERIA);
    expect(entries()).toEqual([]);
  });

  it("warns when the training section is missing, but keeps the rest of the criteria", () => {
    const { logger, entries } = logged();
    const { training: _training, ...old } = TEST_CRITERIA;
    expect(reportCriteria({ ok: true, criteria: old }, logger)).toBe(old);
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "criteria_training_missing" })]);
  });

  it("warns when the criteria are unavailable and gives none", () => {
    const { logger, entries } = logged();
    expect(reportCriteria({ ok: false, reason: "missing", detail: "No existe" }, logger)).toBeNull();
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "criteria_unavailable", reason: "missing" })]);
  });
});

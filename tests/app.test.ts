import { describe, expect, it } from "vitest";
import { reportCriteria, reportPdfConfig } from "../src/app.ts";
import { DEFAULT_PDF_THEME } from "../src/pdf/config.ts";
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

describe("reportPdfConfig", () => {
  it("uses the PDF header of config/pdf.json, or the neutral defaults without it", () => {
    const { logger, entries } = logged();
    const theme = { ...DEFAULT_PDF_THEME, brandName: "Estudio Ficticio" };
    expect(reportPdfConfig({ ok: true, source: "file", theme }, logger)).toBe(theme);
    expect(reportPdfConfig({ ok: true, source: "default", theme: DEFAULT_PDF_THEME }, logger)).toBe(DEFAULT_PDF_THEME);
    expect(entries().map((e) => e.level)).toEqual(["info", "info"]);
  });

  it("an invalid config/pdf.json does not stop the bot: neutral defaults and a warning that says what is wrong", () => {
    const { logger, entries } = logged();
    const detail = "config/pdf.json no es válido. colors.primary: Usa un color hexadecimal de 6 cifras, como #334155";
    expect(reportPdfConfig({ ok: false, reason: "invalid", detail }, logger)).toBe(DEFAULT_PDF_THEME);
    expect(entries()).toEqual([expect.objectContaining({ level: "warn", msg: "pdf_config_invalid", detail })]);
  });
});

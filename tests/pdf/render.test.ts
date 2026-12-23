import { describe, expect, it } from "vitest";
import { DEFAULT_PDF_THEME } from "../../src/pdf/config.ts";
import { PDF_HEALTH_NOTICE } from "../../src/pdf/document.ts";
import { renderPdf } from "../../src/pdf/render.ts";
import { compact, pdfPageTexts, pdfText } from "../helpers/pdf-text.ts";
import { dietShopping, dietStoredPlan, FOODS, GENERATED_AT, routineStoredPlan } from "./fixtures.ts";

const pdfStart = (pdf: Uint8Array) => Buffer.from(pdf.subarray(0, 5)).toString("latin1");

const diet = () =>
  renderPdf("diet", { plan: dietStoredPlan(), foods: FOODS, shopping: dietShopping(), budgetEur: 60, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" });
const routine = () =>
  renderPdf("training", { plan: routineStoredPlan(), activeInjuries: true, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" });

describe("renderPdf", () => {
  it("renders the diet as a valid PDF with its menu, the shopping list and its version and date", async () => {
    const pdf = await diet();
    expect(pdf).toBeInstanceOf(Uint8Array);
    expect(pdfStart(pdf)).toBe("%PDF-");
    const text = compact(pdfText(pdf));
    expect(text).toContain("Dieta");
    expect(text).toContain(compact("Pechuga de pollo"));
    expect(text).toContain(compact("Lista de la compra"));
    expect(text).toContain(compact("Arroz blanco"));
    expect(text).toContain(compact("700 g"));
    expect(text).toContain(compact("Dieta, versión 3. Generado el 15 de enero de 2026 a las 13:00"));
    expect(text).toContain(compact(PDF_HEALTH_NOTICE));
  });

  it("puts the shopping list on a page of its own", async () => {
    const pdf = Buffer.from(await diet()).toString("latin1");
    expect(Number(/\/Type \/Pages[\s\S]*?\/Count (\d+)/.exec(pdf)?.[1])).toBeGreaterThanOrEqual(2);
  });

  it("renders the routine with its exercises, the asterisk and the caution note", async () => {
    const pdf = await routine();
    expect(pdfStart(pdf)).toBe("%PDF-");
    const text = compact(pdfText(pdf));
    for (const phrase of ["Rutina", "Press banca", "*Press militar", "Cuidado: Rango corto, sin bloquear arriba", "4 × 6–8", "RIR"]) {
      expect(text).toContain(compact(phrase));
    }
  });

  it("never leaves a section's closing note alone on a page: it goes with the block it closes", async () => {
    const pages = pdfPageTexts(await routine()).map(compact);
    const note = compact("Calculadas por código: solo cuenta el grupo principal de cada ejercicio de fuerza.");
    const page = pages.find((p) => p.includes(note));
    expect(page).toBeDefined();
    expect(page).toContain(compact("Cuádriceps"));
  });

  it("uses the brand of the configuration when there is one, and none by default", async () => {
    expect(pdfText(await diet())).not.toContain("Estudio Ficticio");
    const theme = { ...DEFAULT_PDF_THEME, brandName: "Estudio Ficticio", subtitle: "Preparación física" };
    const branded = pdfText(
      await renderPdf(
        "diet",
        { plan: dietStoredPlan(), foods: FOODS, shopping: null, budgetEur: null, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" },
        theme,
      ),
    );
    expect(branded).toContain("Estudio Ficticio");
    expect(branded).toContain("Preparación física");
  });

  it("drops characters the standard fonts cannot draw instead of garbling the text", async () => {
    const plan = routineStoredPlan();
    const content = plan.content as { plan: { notes?: string } };
    content.plan.notes = "Sin dolor 💪 ≥ nada";
    const text = pdfText(
      await renderPdf("training", { plan, activeInjuries: false, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" }),
    );
    expect(text).toContain("Sin dolor nada");
    expect(text).not.toMatch(/[^\n -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/u);
  });
});

import { describe, expect, it } from "vitest";
import { DEFAULT_PDF_THEME } from "../../src/pdf/config.ts";
import { PDF_HEALTH_NOTICE } from "../../src/pdf/document.ts";
import { renderPdf } from "../../src/pdf/render.ts";
import { compact, pdfPageTexts, pdfText } from "../helpers/pdf-text.ts";
import { DIET, dietShopping, dietStoredPlan, EXERCISES, FOODS, GENERATED_AT, routineStoredPlan } from "./fixtures.ts";

const pdfStart = (pdf: Uint8Array) => Buffer.from(pdf.subarray(0, 5)).toString("latin1");

const diet = () =>
  renderPdf("diet", { plan: dietStoredPlan(), foods: FOODS, shopping: dietShopping(), budgetEur: 60, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" });
const routine = () =>
  renderPdf("training", { plan: routineStoredPlan(), exercises: EXERCISES, activeInjuries: true, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" });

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

  it("gives each part of the diet its own page, in order", async () => {
    const pages = pdfPageTexts(await diet()).map(compact);
    const pageOf = (phrase: string) => pages.findIndex((page, i) => i > 0 && page.includes(compact(phrase)));
    const parts = ["Menú semanal", "Preparación", "Macronutrientes", "Detalle por día", "Lista de la compra"].map(pageOf);
    expect(parts[0]).toBe(1);
    expect(new Set(parts).size).toBe(5);
    expect(parts).toEqual([...parts].sort((a, b) => a - b));
    expect(pages[1]).not.toContain("kcal");
  });

  it("lays the weekly menu on its side, and only that page", async () => {
    const boxes = [...Buffer.from(await diet()).toString("latin1").matchAll(/\/MediaBox \[0 0 ([\d.]+) ([\d.]+)\]/g)].map((m) => Number(m[1]) > Number(m[2]));
    expect(boxes.filter(Boolean)).toHaveLength(1);
  });

  it("does not lose any food of a menu too long for one page", async () => {
    const meals = Array.from({ length: 8 }, (_, m) => ({
      name: `Comida ${m + 1}`,
      items: Array.from({ length: 15 }, (_, i) => ({ food: "own:3", grams: 100 + m * 15 + i })),
    }));
    const plan = dietStoredPlan({ plan: { days: DIET.days.map(({ day }) => ({ day, meals })) } });
    const pdf = await renderPdf("diet", { plan, foods: FOODS, shopping: null, budgetEur: null, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" });
    const pages = pdfPageTexts(pdf).map(compact);
    const from = pages.findIndex((page, i) => i > 0 && page.includes(compact("Menú semanal")));
    const menuPages = pages.slice(from, pages.findIndex((page, i) => i > from && page.includes(compact("Preparación"))));
    const menu = menuPages.join("");
    expect(menuPages.length).toBeGreaterThan(1);
    for (let grams = 100; grams < 220; grams++) expect(menu.split(`${grams}g`).length - 1).toBe(7);
    for (const page of menuPages) expect(page).toContain("Lunes");
  }, 30_000);

  it("gives each day of the routine its own page", async () => {
    const pages = pdfPageTexts(await routine()).map(compact);
    expect(pages).toHaveLength(5);
    expect(pages[1]).toContain(compact("Press banca"));
    expect(pages[2]).toContain(compact("Sentadilla"));
    expect(pages[3]).toContain(compact("60 min"));
    expect(pages[4]).toContain(compact("Progresión"));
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
      await renderPdf("training", { plan, exercises: EXERCISES, activeInjuries: false, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" }),
    );
    expect(text).toContain("Sin dolor nada");
    expect(text).not.toMatch(/[^\n -ÿ€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/u);
  });
});

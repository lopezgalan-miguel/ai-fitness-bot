import { describe, expect, it } from "vitest";
import { buildShoppingList, dailyTotals, estimateCost } from "../../src/domain/diet.ts";
import { PDF_HEALTH_NOTICE, type PdfBlock, type PdfDocumentModel, type PdfTable } from "../../src/pdf/document.ts";
import { buildDietDocument } from "../../src/pdf/templates/diet.ts";
import { chicken, DIET, dietShopping, dietStoredPlan, FOODS, GENERATED_AT, GENERATED_ES } from "./fixtures.ts";

const base = { foods: FOODS, budgetEur: 60, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" };
const build = (extra: Partial<Parameters<typeof buildDietDocument>[0]> = {}) =>
  buildDietDocument({ plan: dietStoredPlan(), shopping: dietShopping(), ...base, ...extra });

const section = (doc: PdfDocumentModel, title: string) => {
  const found = doc.sections.find((s) => s.title === title);
  if (found === undefined) throw new Error(`Sin sección ${title}`);
  return found;
};
const tables = (blocks: PdfBlock[]) => blocks.filter((b): b is PdfTable => b.kind === "table");
const texts = (blocks: PdfBlock[]) => blocks.flatMap((b) => (b.kind === "paragraph" ? [b.text] : []));

describe("buildDietDocument", () => {
  it("carries the title, the plan's version, the generation date in Madrid, the file name and the health notice", () => {
    const doc = build();
    expect(doc.title).toBe("Dieta");
    expect(doc.fileName).toBe("dieta-v3.pdf");
    expect(doc.meta).toContainEqual({ label: "Versión", value: "3" });
    expect(doc.meta).toContainEqual({ label: "Generado", value: GENERATED_ES });
    expect(doc.meta).toContainEqual({ label: "Fase", value: "Recomposición" });
    expect(doc.footer.label).toBe(`Dieta, versión 3. Generado el ${GENERATED_ES}`);
    expect(doc.footer.notice).toBe(PDF_HEALTH_NOTICE);
  });

  it("shows the weekly menu day by day, with each food's grams and values and the day's total from the code", () => {
    const menu = section(build(), "Menú semanal");
    const days = tables(menu.blocks);
    expect(days.map((t) => t.title)).toEqual(["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]);
    const monday = days[0]!;
    expect(monday.columns.map((c) => c.header)).toEqual(["Comida", "Alimento", "Cantidad", "kcal", "Prot. (g)", "Hid. (g)", "Grasa (g)"]);
    // Cooked rice 250 g = 350 kcal, 7 P, 78 C, 1 F; chicken 300 g = 495, 93, 0, 10.8; oil 30 g = 270, 0, 0, 30.
    expect(monday.rows.map((r) => r.cells)).toEqual([
      ["Comida", "Arroz cocido", "250 g", "350", "7", "78", "1"],
      ["Cena", "Pechuga de pollo", "300 g", "495", "93", "0", "10,8"],
      ["", "Aceite de oliva", "30 g", "270", "0", "0", "30"],
      ["Total del día", "", "", "1115", "100", "78", "41,8"],
    ]);
    expect(monday.rows.at(-1)?.style).toBe("total");
    expect(texts(menu.blocks)).toContain("Bebe agua a lo largo del día.");
  });

  it("next to the grams, counts the pieces of a food sold by units, in the menu and in the shopping list", () => {
    // A fictitious 150 g chicken breast as one piece: 300 g a day are 2; 2100 g a week are 14.
    const foods = new Map(FOODS).set(chicken.ref, { ...chicken, unitWeightG: 150 });
    const sections = buildShoppingList(DIET, foods, (name) => [...foods.values()].find((f) => f.name === name) ?? null);
    const doc = build({ foods, shopping: { sections, cost: estimateCost(sections, new Map()), webPrices: [] } });
    const monday = tables(section(doc, "Menú semanal").blocks)[0]!;
    expect(monday.rows[1]!.cells.slice(1, 3)).toEqual(["Pechuga de pollo", "300 g (2 ud.)"]);
    expect(monday.rows[0]!.cells[2]).toBe("250 g");
    const butcher = section(doc, "Lista de la compra").blocks.find((b) => b.kind === "checklist" && b.title === "Carnicería");
    expect(butcher).toMatchObject({ items: [{ label: "Pechuga de pollo", detail: "2100 g (14 ud.)" }] });
  });

  it("the daily totals match dailyTotals for the stored plan, with the target below", () => {
    const totals = tables(section(build(), "Totales diarios").blocks)[0]!;
    const expected = dailyTotals(DIET, FOODS).days;
    expect(totals.rows).toHaveLength(8);
    for (const [i, { totals: t }] of expected.entries()) {
      expect(totals.rows[i]!.cells.slice(1)).toEqual([t.kcal, t.proteinG, t.carbsG, t.fatG].map((n) => String(n).replace(".", ",")));
    }
    expect(totals.rows.at(-1)).toEqual({ cells: ["Objetivo", "1500", "110", "80", "45"], style: "total" });
  });

  it("the shopping list starts on a new page and matches buildShoppingList: sections, foods bought raw and their grams, with a box each", () => {
    const shopping = section(build(), "Lista de la compra");
    expect(shopping.newPage).toBe(true);
    const lists = shopping.blocks.filter((b) => b.kind === "checklist");
    const expected = dietShopping().sections;
    expect(lists.map((l) => l.title)).toEqual(expected.map((s) => s.section));
    expect(lists.map((l) => l.items)).toEqual(
      expected.map((s) => s.items.map((i) => ({ label: i.name, detail: `${i.grams} g` }))),
    );
    // 250 g of cooked rice a day = 100 g raw: 700 g in the week.
    expect(lists.flatMap((l) => l.items)).toContainEqual({ label: "Arroz blanco", detail: "700 g" });
  });

  it("states the approximate cost and names the foods without a price", () => {
    const { cost } = dietShopping();
    expect(cost.partial).toBe(true);
    const lines = texts(section(build(), "Lista de la compra").blocks);
    expect(lines).toContain(`Coste aproximado de la semana: ${cost.totalEur.toFixed(2).replace(".", ",")} € (presupuesto: 60 €).`);
    expect(lines).toContain("Sin precio, fuera del coste: Aceite de oliva.");
  });

  it("names the foods whose price is an estimate from the web, with the site it comes from", () => {
    const webPrices = [
      { name: "Arroz blanco", url: "https://www.ejemplo.es/arroz?id=1" },
      { name: "Aceite de oliva", url: "https://tienda.example.com/aceite" },
    ];
    const lines = (shopping: ReturnType<typeof dietShopping>) => texts(section(build({ shopping }), "Lista de la compra").blocks).join("\n");
    expect(lines({ ...dietShopping(), webPrices })).toContain(
      "Precios estimados de internet: Arroz blanco (ejemplo.es), Aceite de oliva (tienda.example.com).",
    );
    expect(lines(dietShopping())).not.toContain("internet");
  });

  it("does not state a cost of 0 € when no food has a price: it says the cost cannot be computed yet", () => {
    const shopping = dietShopping();
    const unpriced = shopping.sections.flatMap((s) => s.items.map((i) => i.name));
    const lines = texts(section(build({ shopping: { ...shopping, cost: { totalEur: 0, partial: true, unpriced } } }), "Lista de la compra").blocks);
    expect(lines.join(" ")).not.toMatch(/(^|[^0-9,])0(,00)? €/);
    expect(lines).toContain("Coste de la semana: sin calcular, porque ningún alimento tiene precio todavía (presupuesto: 60 €).");
    expect(lines.join(" ")).not.toMatch(/Sin precio, fuera del coste/);
  });

  it("the shopping list section is always there: without the data to compute it, it says so", () => {
    const doc = build({ shopping: null });
    const shopping = section(doc, "Lista de la compra");
    expect(shopping.newPage).toBe(true);
    expect(texts(shopping.blocks).join(" ")).toMatch(/No he podido calcular la lista de la compra/);
  });

  it("names the foods of the plan that are no longer in the food data", () => {
    const doc = build({ foods: new Map([...FOODS].filter(([ref]) => ref !== "own:4")) });
    const monday = tables(section(doc, "Menú semanal").blocks)[0]!;
    expect(monday.rows[2]!.cells).toEqual(["", "own:4 (desconocido)", "30 g", "—", "—", "—", "—"]);
    expect(texts(section(doc, "Totales diarios").blocks).join(" ")).toContain("own:4");
  });

  it("marks a generic diet", () => {
    const doc = build({ plan: dietStoredPlan({ generic: true }) });
    expect(texts(doc.sections[0]!.blocks).join(" ")).toContain("genérica");
  });
});

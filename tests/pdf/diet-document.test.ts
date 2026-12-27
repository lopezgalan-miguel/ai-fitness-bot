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

  it("details each day, with each food's grams and values and the day's total from the code", () => {
    const menu = section(build(), "Detalle por día");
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
    expect(texts(section(build(), "Notas de la dietista").blocks)).toContain("Bebe agua a lo largo del día.");
  });

  it("next to the grams, counts the pieces of a food sold by units, in the menu and in the shopping list", () => {
    // A fictitious 150 g chicken breast as one piece: 300 g a day are 2; 2100 g a week are 14.
    const foods = new Map(FOODS).set(chicken.ref, { ...chicken, unitWeightG: 150 });
    const sections = buildShoppingList(DIET, foods, (name) => [...foods.values()].find((f) => f.name === name) ?? null);
    const doc = build({ foods, shopping: { sections, cost: estimateCost(sections, new Map()), webPrices: [] } });
    const monday = tables(section(doc, "Detalle por día").blocks)[0]!;
    expect(monday.rows[1]!.cells.slice(1, 3)).toEqual(["Pechuga de pollo", "300 g (2 ud.)"]);
    expect(monday.rows[0]!.cells[2]).toBe("250 g");
    const butcher = section(doc, "Lista de la compra").blocks.find((b) => b.kind === "checklist" && b.title === "Carnicería");
    expect(butcher).toMatchObject({ items: [{ label: "Pechuga de pollo", detail: "2100 g (14 ud.)" }] });
  });

  it("the daily totals match dailyTotals for the stored plan, with the target below", () => {
    const totals = tables(section(build(), "Macronutrientes").blocks)[0]!;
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
    const monday = tables(section(doc, "Detalle por día").blocks)[0]!;
    expect(monday.rows[2]!.cells).toEqual(["", "own:4 (desconocido)", "30 g", "—", "—", "—", "—"]);
    expect(texts(section(doc, "Macronutrientes").blocks).join(" ")).toContain("own:4");
  });

  it("marks a generic diet", () => {
    const doc = build({ plan: dietStoredPlan({ generic: true }) });
    expect(texts(doc.sections[0]!.blocks).join(" ")).toContain("genérica");
  });

  it("opens with the daily target, without the menu", () => {
    const [first] = build().sections;
    expect(first!.title).toBe("Tu objetivo diario");
    const stats = first!.blocks.find((b) => b.kind === "stats");
    expect(stats?.items.map(({ label, value, unit }) => `${label} ${value} ${unit}`)).toEqual(["Energía 1500 kcal", "Proteínas 110 g", "Hidratos 80 g", "Grasas 45 g"]);
  });

  it("the menu is a grid of days and meals with only the foods and their amounts", () => {
    const menu = section(build(), "Menú semanal");
    expect(menu).toMatchObject({ newPage: true, landscape: true });
    const grid = menu.blocks[0]!;
    if (grid.kind !== "weekGrid") throw new Error("Sin cuadrícula");
    expect(grid.columns).toEqual(["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"]);
    expect(grid.rows.map((r) => r.label)).toEqual(["Comida", "Cena"]);
    expect(grid.rows[1]!.cells[0]).toEqual([{ name: "Pechuga de pollo", detail: "300 g" }, { name: "Aceite de oliva", detail: "30 g" }]);
  });

  it("puts a meal that only some days have in its place, and leaves the other days empty", () => {
    const plan = structuredClone(DIET);
    plan.days[1]!.meals.splice(1, 0, { name: "Merienda", items: [{ food: "own:1", grams: 50 }] });
    const grid = section(build({ plan: dietStoredPlan({ plan }) }), "Menú semanal").blocks[0]!;
    if (grid.kind !== "weekGrid") throw new Error("Sin cuadrícula");
    expect(grid.rows.map((r) => r.label)).toEqual(["Comida", "Merienda", "Cena"]);
    expect(grid.rows[1]!.cells.map((c) => c.length)).toEqual([0, 1, 0, 0, 0, 0, 0]);
  });

  it("explains how each meal is cooked, once for the days that repeat it, with the raw weight from the code", () => {
    const plan = structuredClone(DIET);
    for (const day of plan.days) day.meals[1]!.preparation = "Pollo a la plancha.";
    plan.days[6]!.meals[1]!.preparation = "Pollo al horno.";
    const blocks = section(build({ plan: dietStoredPlan({ plan }) }), "Preparación").blocks;
    expect(blocks).toEqual([
      { kind: "recipe", title: "Comida", when: "Todos los días", items: [{ label: "Arroz cocido", detail: "250 g, 100 g en crudo" }], text: null },
      expect.objectContaining({ title: "Cena", when: "Lunes, martes, miércoles, jueves, viernes y sábado", text: "Pollo a la plancha." }),
      expect.objectContaining({ title: "Cena", when: "Domingo", text: "Pollo al horno." }),
    ]);
  });

  it("says so when the plan was saved without cooking instructions", () => {
    expect(texts(section(build(), "Preparación").blocks).join(" ")).toContain("sin indicaciones de cocina");
  });

  it("shows where the energy of each day comes from, with the target last", () => {
    const energy = section(build(), "Macronutrientes").blocks[0]!;
    if (energy.kind !== "shares") throw new Error("Sin barras");
    expect(energy.series).toEqual(["Proteínas", "Hidratos", "Grasas"]);
    expect(energy.rows).toHaveLength(8);
    // 110 g × 4 + 80 g × 4 + 45 g × 9 = 1165 kcal: 37.8 %, 27.5 % and 34.8 %.
    expect(energy.rows.at(-1)).toMatchObject({ label: "Objetivo", detail: "38 % · 27 % · 35 %", strong: true });
  });
});

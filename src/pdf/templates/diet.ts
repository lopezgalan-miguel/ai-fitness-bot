import type { StoredDietPlan } from "../../agents/dietitian/tools/index.ts";
import { approxUnits, dailyTotals, itemTotals, type ShoppingSection, type Totals } from "../../domain/diet.ts";
import type { Food } from "../../domain/foods.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import type { PlanShopping } from "../../foods/shopping.ts";
import type { StoredPlan } from "../../storage/repos/plans-repo.ts";
import {
  capitalize,
  documentFrame,
  formatEur,
  formatGrams,
  formatNumber,
  type PdfBlock,
  type PdfColumn,
  type PdfDocumentModel,
  type PdfRow,
  type PdfSection,
} from "../document.ts";

export type DietPdfData = {
  /** A stored diet plan (type `diet`). */
  plan: StoredPlan;
  /** The plan's foods by reference, from the food data: names and values per 100 g. */
  foods: Map<string, Food>;
  /** The plan's shopping list and cost, from code; null if it could not be computed. */
  shopping: PlanShopping | null;
  budgetEur: number | null;
  generatedAt: Date;
  timezone: string;
};

const DASH = "—";
const kcal = (value: number) => formatNumber(value, 0);
const grams = (value: number) => formatNumber(value, 1);
const totalCells = (t: Totals) => [kcal(t.kcal), grams(t.proteinG), grams(t.carbsG), grams(t.fatG)];

const MENU_COLUMNS: PdfColumn[] = [
  { header: "Comida", width: 14 },
  { header: "Alimento", width: 30 },
  { header: "Cantidad", width: 16, align: "right" },
  { header: "kcal", width: 10, align: "right" },
  { header: "Prot. (g)", width: 10, align: "right" },
  { header: "Hid. (g)", width: 10, align: "right" },
  { header: "Grasa (g)", width: 10, align: "right" },
];

/** Grams with the pieces of a food sold by units next to them: «110 g (2 ud.)». */
const withUnits = (grams: string, units: number | null) => (units === null ? grams : `${grams} (${units} ud.)`);

/** The site of a web price: the whole address, which the dietitian gives, does not fit in a line. */
const siteOf = (url: string) => new URL(url).hostname.replace(/^www\./, "");

function shoppingBlocks(shopping: PlanShopping | null, budgetEur: number | null): PdfBlock[] {
  if (shopping === null || shopping.sections.length === 0) {
    return [
      {
        kind: "paragraph",
        style: "caution",
        text:
          "No he podido calcular la lista de la compra: faltan los datos de los alimentos del plan. Pídemela más tarde " +
          "con /pdf o pregúntale al dietista.",
      },
    ];
  }
  const { sections, cost, webPrices } = shopping;
  const budget = budgetEur === null ? "" : ` (presupuesto: ${formatEur(budgetEur)})`;
  return [
    {
      kind: "paragraph",
      style: "muted",
      text: "Cantidades para una semana. Lo que se pesa cocinado se compra en crudo, con la equivalencia de la lista de alimentos.",
    },
    ...sections.map((section): PdfBlock => ({
      kind: "checklist",
      title: section.section,
      items: section.items.map((item) => ({ label: item.name, detail: withUnits(formatGrams(item.grams), item.units ?? null) })),
    })),
    ...costBlocks(sections, cost, budget),
    ...(webPrices.length === 0
      ? []
      : [
          {
            kind: "paragraph" as const,
            style: "muted" as const,
            text: `Precios estimados de internet: ${webPrices.map(({ name, url }) => `${name} (${siteOf(url)})`).join(", ")}.`,
          },
        ]),
  ];
}

/** The cost line: with no price at all there is no cost to state, not a cost of 0 €. */
function costBlocks(sections: ShoppingSection[], cost: { totalEur: number; unpriced: string[] }, budget: string): PdfBlock[] {
  const itemCount = sections.reduce((n, s) => n + s.items.length, 0);
  if (itemCount > 0 && cost.unpriced.length >= itemCount) {
    return [{ kind: "paragraph", text: `Coste de la semana: sin calcular, porque ningún alimento tiene precio todavía${budget}.` }];
  }
  return [
    { kind: "paragraph", text: `Coste aproximado de la semana: ${formatEur(cost.totalEur)}${budget}.` },
    ...(cost.unpriced.length === 0
      ? []
      : [{ kind: "paragraph" as const, style: "muted" as const, text: `Sin precio, fuera del coste: ${cost.unpriced.join(", ")}.` }]),
  ];
}

/** The diet's PDF from its stored plan: weekly menu, daily totals and the shopping list with its cost. */
export function buildDietDocument(data: DietPdfData): PdfDocumentModel {
  const { plan: stored, foods, shopping, budgetEur, generatedAt, timezone } = data;
  const content = stored.content as StoredDietPlan;
  const { plan, targets } = content;
  const frame = documentFrame("Dieta", stored.version, generatedAt, timezone);
  const totals = dailyTotals(plan, foods);

  const menuIntro: PdfBlock[] = [];
  if (content.generic === true) {
    menuIntro.push({
      kind: "paragraph",
      style: "caution",
      text: "Dieta genérica, de mantenimiento: se hizo antes de terminar la entrevista y no está ajustada a tu objetivo.",
    });
  }
  const days = plan.days.map((day, i): PdfBlock => {
    const rows: PdfRow[] = day.meals.flatMap((meal) =>
      meal.items.map((item, j) => {
        const food = foods.get(item.food);
        const name = food?.name ?? `${item.food} (desconocido)`;
        const values = food === undefined ? [DASH, DASH, DASH, DASH] : totalCells(itemTotals(food, item.grams));
        const grams = withUnits(formatGrams(item.grams), food === undefined ? null : approxUnits(item.grams, food.unitWeightG));
        return { cells: [j === 0 ? meal.name : "", name, grams, ...values] };
      }),
    );
    const dayTotals = totals.days[i]!.totals;
    rows.push({ cells: ["Total del día", "", "", ...totalCells(dayTotals)], style: "total" });
    return { kind: "table", title: capitalize(DAY_ES[day.day]), columns: MENU_COLUMNS, rows };
  });
  const notes: PdfBlock[] = plan.notes === undefined ? [] : [{ kind: "paragraph", text: plan.notes }];

  const totalsTable: PdfBlock = {
    kind: "table",
    columns: [
      { header: "Día", width: 28 },
      { header: "kcal", width: 18, align: "right" },
      { header: "Proteínas (g)", width: 18, align: "right" },
      { header: "Hidratos (g)", width: 18, align: "right" },
      { header: "Grasas (g)", width: 18, align: "right" },
    ],
    rows: [
      ...totals.days.map((d) => ({ cells: [capitalize(DAY_ES[d.day]), ...totalCells(d.totals)] })),
      {
        cells: ["Objetivo", kcal(targets.targetKcal), grams(targets.proteinG), grams(targets.carbsG), grams(targets.fatG)],
        style: "total",
      },
    ],
  };
  const unknown: PdfBlock[] =
    totals.unknownFoods.length === 0
      ? []
      : [{ kind: "paragraph", style: "caution", text: `Sin datos de ${totals.unknownFoods.join(", ")}: los totales no los cuentan.` }];

  const sections: PdfSection[] = [
    { title: "Menú semanal", blocks: [...menuIntro, ...days, ...notes] },
    { title: "Totales diarios", blocks: [totalsTable, ...unknown] },
    { title: "Lista de la compra", newPage: true, blocks: shoppingBlocks(shopping, budgetEur) },
  ];
  return {
    title: "Dieta",
    fileName: `dieta-v${stored.version}.pdf`,
    meta: [
      frame.version,
      { label: "Fase", value: content.phase },
      { label: "Objetivo diario", value: `${kcal(targets.targetKcal)} kcal` },
      frame.generated,
    ],
    sections,
    footer: frame.footer,
  };
}

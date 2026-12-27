import type { StoredDietPlan } from "../../agents/dietitian/tools/index.ts";
import { approxUnits, dailyTotals, itemTotals, macroShares, type DietPlan, type ShoppingSection, type Totals } from "../../domain/diet.ts";
import { foodKey, type Food } from "../../domain/foods.ts";
import { rawGrams } from "../../domain/portions.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import type { PlanShopping } from "../../foods/shopping.ts";
import type { StoredPlan } from "../../storage/repos/plans-repo.ts";
import {
  capitalize,
  documentFrame,
  formatEur,
  formatGrams,
  formatList,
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

type Meal = DietPlan["days"][number]["meals"][number];

const DASH = "—";
const kcal = (value: number) => formatNumber(value, 0);
const grams = (value: number) => formatNumber(value, 1);
const totalCells = (t: Totals) => [kcal(t.kcal), grams(t.proteinG), grams(t.carbsG), grams(t.fatG)];

const DETAIL_COLUMNS: PdfColumn[] = [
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
          "con /pdf o pregúntale a la dietista.",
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

/** Same key, same meal of the day, however each day writes it. */
const mealKey = (name: string) => foodKey(name);

/** The meals of the week in order, each once: a meal that only some days have goes after the one before it. */
function mealNames(plan: DietPlan): string[] {
  const names: string[] = [];
  for (const { meals } of plan.days) {
    let at = -1;
    for (const { name } of meals) {
      const found = names.findIndex((known) => mealKey(known) === mealKey(name));
      if (found === -1) names.splice(at + 1, 0, name);
      at = found === -1 ? at + 1 : found;
    }
  }
  return names;
}

const nameOf = (foods: Map<string, Food>, ref: string) => foods.get(ref)?.name ?? `${ref} (desconocido)`;
const amountOf = (food: Food | undefined, grams: number) =>
  withUnits(formatGrams(grams), food === undefined ? null : approxUnits(grams, food.unitWeightG));

function weekGrid(plan: DietPlan, foods: Map<string, Food>): PdfBlock {
  return {
    kind: "weekGrid",
    columns: plan.days.map(({ day }) => capitalize(DAY_ES[day])),
    rows: mealNames(plan).map((label) => ({
      label,
      cells: plan.days.map(({ meals }) =>
        meals
          .filter(({ name }) => mealKey(name) === mealKey(label))
          .flatMap(({ items }) => items.map(({ food, grams }) => ({ name: nameOf(foods, food), detail: amountOf(foods.get(food), grams) }))),
      ),
    })),
  };
}

/**
 * How each meal is cooked, once however many days repeat it: the dietitian's steps, and the raw weight
 * of what the plan weighs cooked. A meal with neither (yogurt with fruit) needs no card.
 */
function recipeBlocks(plan: DietPlan, foods: Map<string, Food>): PdfBlock[] {
  const recipes = new Map<string, { meal: Meal; days: string[] }>();
  for (const { day, meals } of plan.days) {
    for (const meal of meals) {
      if (meal.preparation === undefined && meal.items.every(({ food }) => (foods.get(food)?.rawFood ?? null) === null)) continue;
      const key = JSON.stringify([mealKey(meal.name), meal.items.map(({ food, grams }) => [food, grams]), meal.preparation ?? null]);
      const recipe = recipes.get(key) ?? { meal, days: [] };
      if (!recipe.days.includes(DAY_ES[day])) recipe.days.push(DAY_ES[day]);
      recipes.set(key, recipe);
    }
  }
  const cards = [...recipes.values()].map(({ meal, days }): PdfBlock => ({
    kind: "recipe",
    title: meal.name,
    when: days.length === plan.days.length ? "Todos los días" : capitalize(formatList(days)),
    items: meal.items.map(({ food: ref, grams }) => {
      const food = foods.get(ref);
      const raw = food === undefined || food.rawFood === null ? "" : `, ${formatGrams(rawGrams(food, grams))} en crudo`;
      return { label: nameOf(foods, ref), detail: `${amountOf(food, grams)}${raw}` };
    }),
    text: meal.preparation ?? null,
  }));
  const written = plan.days.some(({ meals }) => meals.some(({ preparation }) => preparation !== undefined));
  return [
    ...(written
      ? []
      : [
          {
            kind: "paragraph" as const,
            style: "caution" as const,
            text: "Esta dieta se guardó sin indicaciones de cocina. Pídele a la dietista que las añada y te llegarán al activar la nueva versión.",
          },
        ]),
    ...cards,
  ];
}

const MACRO_NAMES = ["Proteínas", "Hidratos", "Grasas"];

/** Where the energy of each day comes from, next to the target. */
function macroBars(rows: { label: string; totals: Omit<Totals, "kcal">; strong?: boolean }[]): PdfBlock {
  return {
    kind: "shares",
    title: "De dónde sale la energía de cada día",
    series: MACRO_NAMES,
    rows: rows.map(({ label, totals, strong }) => {
      const shares = macroShares(totals);
      const parts = shares === null ? [] : [shares.proteinPct, shares.carbsPct, shares.fatPct];
      return {
        label,
        detail: parts.length === 0 ? DASH : parts.map((part) => `${formatNumber(part, 0)} %`).join(" · "),
        parts,
        ...(strong === true ? { strong } : {}),
      };
    }),
  };
}

/**
 * The diet's PDF from its stored plan, one thing per page: the targets, the week's menu, how it is
 * cooked, the macros of each day, the values of each food and the shopping list with its cost.
 */
export function buildDietDocument(data: DietPdfData): PdfDocumentModel {
  const { plan: stored, foods, shopping, budgetEur, generatedAt, timezone } = data;
  const content = stored.content as StoredDietPlan;
  const { plan, targets } = content;
  const frame = documentFrame("Dieta", stored.version, generatedAt, timezone);
  const totals = dailyTotals(plan, foods);

  const summary: PdfBlock[] = [];
  if (content.generic === true) {
    summary.push({
      kind: "paragraph",
      style: "caution",
      text: "Dieta genérica, de mantenimiento: se hizo antes de terminar la entrevista y no está ajustada a tu objetivo.",
    });
  }
  summary.push({
    kind: "stats",
    items: [
      { label: "Energía", value: kcal(targets.targetKcal), unit: "kcal", strong: true },
      { label: "Proteínas", value: grams(targets.proteinG), unit: "g" },
      { label: "Hidratos", value: grams(targets.carbsG), unit: "g" },
      { label: "Grasas", value: grams(targets.fatG), unit: "g" },
    ],
  });

  const days = plan.days.map((day, i): PdfBlock => {
    const rows: PdfRow[] = day.meals.flatMap((meal) =>
      meal.items.map((item, j) => {
        const food = foods.get(item.food);
        const values = food === undefined ? [DASH, DASH, DASH, DASH] : totalCells(itemTotals(food, item.grams));
        return { cells: [j === 0 ? meal.name : "", nameOf(foods, item.food), amountOf(food, item.grams), ...values] };
      }),
    );
    rows.push({ cells: ["Total del día", "", "", ...totalCells(totals.days[i]!.totals)], style: "total" });
    return { kind: "table", title: capitalize(DAY_ES[day.day]), columns: DETAIL_COLUMNS, rows };
  });

  const totalsTable: PdfBlock = {
    kind: "table",
    title: "Totales de cada día",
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
  const energy = macroBars([
    ...totals.days.map((d) => ({ label: capitalize(DAY_ES[d.day]), totals: d.totals })),
    { label: "Objetivo", totals: targets, strong: true },
  ]);

  const contents: PdfBlock = {
    kind: "table",
    columns: [
      { header: "Parte", width: 30 },
      { header: "Para qué te sirve", width: 70 },
    ],
    rows: [
      { cells: ["Menú semanal", "Qué comes cada día, en una hoja para imprimir"] },
      { cells: ["Preparación", "Cómo se cocina cada comida"] },
      { cells: ["Macronutrientes", "Las calorías y los macros de cada día frente a tu objetivo"] },
      { cells: ["Detalle por día", "Los valores de cada alimento, para consultarlos"] },
      { cells: ["Lista de la compra", "Lo que necesitas para la semana y su coste aproximado"] },
    ],
  };

  const sections: PdfSection[] = [
    { title: "Tu objetivo diario", blocks: summary },
    ...(plan.notes === undefined ? [] : [{ title: "Notas de la dietista", blocks: [{ kind: "paragraph" as const, text: plan.notes }] }]),
    { title: "En este PDF", blocks: [contents] },
    { title: "Menú semanal", newPage: true, landscape: true, blocks: [weekGrid(plan, foods)] },
    { title: "Preparación", subtitle: "Cómo se cocina cada comida", newPage: true, blocks: recipeBlocks(plan, foods) },
    { title: "Macronutrientes", subtitle: "Cada día frente a tu objetivo", newPage: true, blocks: [energy, totalsTable, ...unknown] },
    { title: "Detalle por día", subtitle: "Los valores de cada alimento, para consultarlos", newPage: true, blocks: days },
    { title: "Lista de la compra", subtitle: "Para una semana", newPage: true, blocks: shoppingBlocks(shopping, budgetEur) },
  ];
  return {
    title: "Dieta",
    fileName: `dieta-v${stored.version}.pdf`,
    meta: [frame.version, { label: "Fase", value: content.phase }, frame.generated],
    sections,
    footer: frame.footer,
  };
}

import type { Per100g } from "./foods.ts";

/** Values as a page gives them, for some grams of the food (100, or a serving). */
export type WebNutrition = { grams: number; kcal: number; proteinG: number; carbsG: number; fatG: number };
/** A price as a page gives it: euros for an amount of the food (one kilo for a price per kilo). */
export type WebPrice = { priceEur: number; amount: number; unit: "g" | "kg" };

/** A whole number of the text, never part of a longer one: 250 · 8,5 · 8.5 · 1.250 · 1.250,50 */
const NUMBER = String.raw`(?<![\d.,])(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?!\d|[.,]\d)`;
const EURO = String.raw`(?:€|euros?\b|eur\b)`;
const UNIT = String.raw`(g|gr|grs|gramos?|kg|kgs|kilos?|kilogramos?)\b`;
/** What a price is for, right after it: €/kg, € por 100 g, euros el kilo, €/l. */
const PER = String.raw`(?:\s*(?:/|por|el|al|cada)\s*(?:cada\s+)?(?:${NUMBER}\s*)?(g|gr|grs|gramos?|kg|kgs|kilos?|kilogramos?|l|litros?|ml|cl)\b)`;

/** What a written number can mean: «1.250» is 1250 in Spanish and 1.25 on many pages. */
function readings(written: string): number[] {
  const decimal = Number(written.replace(",", "."));
  const thousands = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(written) ? Number(written.replaceAll(".", "").replace(",", ".")) : NaN;
  return [decimal, thousands].filter(Number.isFinite);
}

const matches = (text: string, pattern: string) => [...text.matchAll(new RegExp(pattern, "gi"))];
const has = (text: string, pattern: string, value: number) =>
  matches(text, pattern).some((match) => readings(match[1] as string).includes(value));

/** Grams of a written amount in g or kg, in each of its readings; none for a volume. */
function gramsOf(written: string, unit: string): number[] {
  if (/^(?:l|ml|cl)/i.test(unit)) return [];
  return readings(written).map((value) => (/^k/i.test(unit) ? value * 1000 : value));
}
const same = (a: number, b: number) => Math.abs(a - b) < 1e-6;

/** kcal of the macros; fibre and alcohol are not in them. */
const macroKcal = ({ proteinG, carbsG, fatG }: WebNutrition) => 4 * proteinG + 4 * carbsG + 9 * fatG;

/**
 * Labels often write «(kJ/kcal): 556/133», so the unit next to a figure does not always tell. In a text
 * with kilojoules, an energy about 4.2 times that of its macros is the one in kJ.
 */
function looksLikeKilojoules(text: string, facts: WebNutrition): boolean {
  const expected = macroKcal(facts);
  if (expected <= 0 || !/kj\b|kiloj/i.test(text)) return false;
  const ratio = facts.kcal / expected;
  return ratio > 3.3 && ratio < 5;
}

/** The figures, by their Spanish name, that the text of a result does not contain. A figure in kJ does not count. */
export function missingNutrition(text: string, facts: WebNutrition): string[] {
  const figure = (value: number) => has(text, String.raw`${NUMBER}(?!\s*(?:kj\b|kiloj))`, value);
  const grams = matches(text, String.raw`${NUMBER}\s*${UNIT}`).flatMap((m) => gramsOf(m[1] as string, m[2] as string));
  const found: [string, boolean][] = [
    ["gramos", grams.some((value) => same(value, facts.grams))],
    ["kcal", figure(facts.kcal) && !looksLikeKilojoules(text, facts)],
    ["proteínas", figure(facts.proteinG)],
    ["hidratos", figure(facts.carbsG)],
    ["grasas", figure(facts.fatG)],
  ];
  return found.filter(([, ok]) => !ok).map(([name]) => name);
}

/** Weights that can be a package's: not the basis of other figures («por 100 g», «/100 g»), and a multipack as a whole. */
function packageGrams(text: string): number[] {
  return matches(text, String.raw`(?:(?<![\d.,])(\d+)\s*[x×]\s*)?${NUMBER}\s*${UNIT}`).flatMap((match) => {
    const before = text.slice(0, match.index);
    if (/(?:\/|\bpor|\bcada|\bper)\s*$/i.test(before)) return [];
    // «1 250 g» is a spaced thousand, not 250 g.
    if (match[1] === undefined && /\d\s$/.test(before)) return [];
    return gramsOf(match[2] as string, match[3] as string).map((grams) => grams * Number(match[1] ?? 1));
  });
}

/** Each price in euros with this value, and the grams it is for when the text says so right after it. */
function pricesOf(text: string, priceEur: number): { per: number[] | null }[] {
  const written = [
    ...matches(text, String.raw`${NUMBER}\s*${EURO}${PER}?`),
    ...matches(text, String.raw`(?<!\d\s*)€\s*${NUMBER}${PER}?`),
  ];
  return written
    .filter((match) => readings(match[1] as string).includes(priceEur))
    .map((match) => ({ per: match[3] === undefined ? null : gramsOf(match[2] ?? "1", match[3]) }));
}

/** What the text lacks of a price. A price followed by its unit («€/kg») is only for that unit, never for the package. */
export function missingPrice(text: string, { priceEur, amount, unit }: WebPrice): string[] {
  const grams = unit === "kg" ? amount * 1000 : amount;
  const prices = pricesOf(text, priceEur);
  const inPackage = packageGrams(text).some((value) => same(value, grams));
  const quantity =
    prices.length === 0 ? inPackage : prices.some(({ per }) => (per === null ? inPackage : per.some((value) => same(value, grams))));
  return [...(prices.length > 0 ? [] : ["precio en euros"]), ...(quantity ? [] : ["cantidad"])];
}

/** The names of the figures that are nowhere in a text. A zero is not looked for: nobody says it. */
export function missingFigures(text: string, figures: Record<string, number>): string[] {
  return Object.entries(figures)
    .filter(([, value]) => value !== 0 && !has(text, NUMBER, value))
    .map(([name]) => name);
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function toPer100g({ grams, kcal, proteinG, carbsG, fatG }: WebNutrition): Per100g {
  const scale = (value: number) => round2((value * 100) / grams);
  return { kcal: scale(kcal), proteinG: scale(proteinG), carbsG: scale(carbsG), fatG: scale(fatG) };
}

export const toPricePerKg = ({ priceEur, amount, unit }: WebPrice): number =>
  round2(priceEur / (unit === "g" ? amount / 1000 : amount));

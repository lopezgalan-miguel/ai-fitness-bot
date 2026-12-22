import type { Per100g } from "./foods.ts";

/** Values as a page gives them, for some grams of the food (100, or a serving). */
export type WebNutrition = { grams: number; kcal: number; proteinG: number; carbsG: number; fatG: number };
/** A price as a page gives it: euros for an amount of the food (one kilo for a price per kilo). */
export type WebPrice = { priceEur: number; amount: number; unit: "g" | "kg" };

/** A whole number of the text, never part of a longer one: 250 · 8,5 · 8.5 · 1.250 · 1.250,50 */
const NUMBER = String.raw`(?<![\d.,])(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)(?!\d|[.,]\d)`;
const EURO = String.raw`(?:€|euros?\b|eur\b)`;

/** What a written number can mean: «1.250» is 1250 in Spanish and 1.25 on many pages. */
function readings(written: string): number[] {
  const decimal = Number(written.replace(",", "."));
  const thousands = /^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(written) ? Number(written.replaceAll(".", "").replace(",", ".")) : NaN;
  return [decimal, thousands].filter(Number.isFinite);
}

const has = (text: string, pattern: string, value: number) =>
  [...text.matchAll(new RegExp(pattern, "gi"))].some((match) => readings(match[1] as string).includes(value));

const hasAmount = (text: string, amount: number, unit: "g" | "kg") =>
  has(text, NUMBER + (unit === "g" ? String.raw`\s*(?:g|gr|grs|gramos?)\b` : String.raw`\s*(?:kg|kgs|kilos?|kilogramos?)\b`), amount);

const PER_KILO = new RegExp(String.raw`${EURO}\s*(?:/|por|el|al)\s*(?:kg|kilo|kilogramo)\b`, "i");

/** The figures, by their Spanish name, that the text of a result does not contain. A figure in kJ does not count. */
export function missingNutrition(text: string, facts: WebNutrition): string[] {
  const figure = (value: number) => has(text, String.raw`${NUMBER}(?!\s*kj\b)`, value);
  const found: [string, boolean][] = [
    ["gramos", hasAmount(text, facts.grams, "g")],
    ["kcal", figure(facts.kcal)],
    ["proteínas", figure(facts.proteinG)],
    ["hidratos", figure(facts.carbsG)],
    ["grasas", figure(facts.fatG)],
  ];
  return found.filter(([, ok]) => !ok).map(([name]) => name);
}

export function missingPrice(text: string, { priceEur, amount, unit }: WebPrice): string[] {
  const price = has(text, String.raw`${NUMBER}\s*${EURO}`, priceEur) || has(text, String.raw`€\s*${NUMBER}`, priceEur);
  const quantity = hasAmount(text, amount, unit) || (unit === "kg" && amount === 1 && PER_KILO.test(text));
  return [...(price ? [] : ["precio en euros"]), ...(quantity ? [] : ["cantidad"])];
}

const round2 = (value: number) => Math.round(value * 100) / 100;

export function toPer100g({ grams, kcal, proteinG, carbsG, fatG }: WebNutrition): Per100g {
  const scale = (value: number) => round2((value * 100) / grams);
  return { kcal: scale(kcal), proteinG: scale(proteinG), carbsG: scale(carbsG), fatG: scale(fatG) };
}

export const toPricePerKg = ({ priceEur, amount, unit }: WebPrice): number =>
  round2(priceEur / (unit === "g" ? amount / 1000 : amount));

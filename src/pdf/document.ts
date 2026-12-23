import type { Tone } from "../domain/body.ts";

/**
 * The content of a PDF, before any layout: sections with tables, checklists and paragraphs, all text.
 * The templates build it from a stored plan with code (no model); the renderer only lays it out.
 */

export type PdfColumn = { header: string; /** Share of the width, in %. */ width: number; align?: "left" | "right" };
export type PdfRow = { cells: string[]; style?: "total" | "caution" };
export type PdfTable = { kind: "table"; title?: string; columns: PdfColumn[]; rows: PdfRow[] };
export type PdfParagraph = { kind: "paragraph"; text: string; style?: "muted" | "caution" };
/** Items to tick off, each with an empty box: the shopping list. */
export type PdfChecklist = { kind: "checklist"; title: string; items: { label: string; detail: string }[] };
/** Cards side by side, each with one figure. `strong`: on the color of the band. */
export type PdfBadge = { text: string; tone: Tone };
export type PdfStat = { label: string; value: string; unit?: string; note?: string; badge?: PdfBadge; strong?: boolean };
export type PdfStats = { kind: "stats"; items: PdfStat[] };
/** Shares of a whole, each with its bar. */
export type PdfBars = { kind: "bars"; title: string; items: { name: string; detail: string; pct: number; note?: string }[] };
export type PdfBlock = PdfTable | PdfParagraph | PdfChecklist | PdfStats | PdfBars;
/** `newPage`: the section starts on a page of its own, to print it alone. */
export type PdfSection = { title: string; blocks: PdfBlock[]; newPage?: boolean };

export type PdfDocumentModel = {
  /** «Dieta» or «Rutina»: the title of the band. */
  title: string;
  fileName: string;
  /** Version, phase, dates…: the card under the title. */
  meta: { label: string; value: string }[];
  sections: PdfSection[];
  /** On every page: what the document is (with its version and date) and the short health notice. */
  footer: { label: string; notice: string };
};

/** Short version of the README notice, at the foot of every page. */
export const PDF_HEALTH_NOTICE =
  "Aviso: documento generado por un proyecto personal; no es un producto sanitario ni sustituye a un profesional, y sus " +
  "cifras son aproximadas. Consulta a un profesional antes de cambiar tu dieta o tu entrenamiento, sobre todo si tienes " +
  "una patología, tomas medicación, estás embarazada o eres menor de edad.";

/** In a routine with active injuries or exercises with a caution. */
export const PDF_PROFESSIONAL_ADVICE =
  "Tienes lesiones o molestias activas, o ejercicios con un reparo del fisioterapeuta: consulta a un profesional " +
  "sanitario (fisioterapeuta o médico) para que las valore, y para si algo te duele al entrenar.";

const numberFormat = new Map<number, Intl.NumberFormat>();

/**
 * A number in Spanish: comma for decimals and, from five digits, a point for thousands (1500, 12.500),
 * up to `decimals` decimals.
 */
export function formatNumber(value: number, decimals = 1): string {
  let format = numberFormat.get(decimals);
  if (format === undefined) {
    format = new Intl.NumberFormat("es-ES", { maximumFractionDigits: decimals });
    numberFormat.set(decimals, format);
  }
  return format.format(value);
}

/** Whole grams: «250 g», «1250 g». */
export const formatGrams = (grams: number) => `${formatNumber(grams, 0)} g`;

/** Euros with two decimals («15,75 €»); whole amounts without them («60 €»). */
export const formatEur = (eur: number) =>
  Number.isInteger(eur) ? `${eur} €` : `${eur.toFixed(2).replace(".", ",")} €`;

/** «15 de enero de 2026 a las 13:00», in the given time zone. */
export const formatDateTime = (date: Date, timeZone: string) =>
  new Intl.DateTimeFormat("es-ES", { timeZone, dateStyle: "long", timeStyle: "short" }).format(date);

/** A local date AAAA-MM-DD as «5 de enero de 2026». */
export const formatLocalDate = (isoDate: string) =>
  new Intl.DateTimeFormat("es-ES", { timeZone: "UTC", dateStyle: "long" }).format(new Date(`${isoDate}T00:00:00Z`));

export const capitalize = (text: string) => text.charAt(0).toLocaleUpperCase("es-ES") + text.slice(1);

/** The parts every document shares: version and date in the meta card and in the footer. */
export function documentFrame(title: string, version: number, generatedAt: Date, timezone: string) {
  const generated = formatDateTime(generatedAt, timezone);
  return {
    version: { label: "Versión", value: String(version) },
    generated: { label: "Generado", value: generated },
    footer: { label: `${title}, versión ${version}. Generado el ${generated}`, notice: PDF_HEALTH_NOTICE },
  };
}

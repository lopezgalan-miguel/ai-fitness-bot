import type { Tone } from "../domain/body.ts";
import type { MuscleGroup } from "../domain/training.ts";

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
/** A week at a glance: a column per day and a row per meal, each cell with its foods. */
export type PdfWeekGrid = { kind: "weekGrid"; columns: string[]; rows: { label: string; cells: { name: string; detail: string }[][] }[] };
/** How a meal is cooked: its foods on the left, the steps on the right. */
export type PdfRecipe = { kind: "recipe"; title: string; when: string; items: { label: string; detail: string }[]; text: string | null };
/** Horizontal bars; each row's parts are a share of the width, in %, one per series. A legend with two or more series. */
export type PdfShares = { kind: "shares"; title?: string; series: string[]; rows: { label: string; detail: string; parts: number[]; strong?: boolean }[] };
/** The muscle groups to fill in a drawing of the body: the main ones, and the ones that help. */
export type PdfMuscles = { main: MuscleGroup[]; secondary: MuscleGroup[] };
/** The drawing of the body, large, with the names of its groups. */
export type PdfBodyMap = { kind: "bodyMap"; muscles: PdfMuscles; mainLabel: string; secondaryLabel: string | null };
/** One exercise (or activity) of a session: its figures large, its notes and its muscles. */
export type PdfExercise = {
  kind: "exercise";
  /** Its place in the session; null for an activity. */
  number: number | null;
  title: string;
  tags: string[];
  figures: { label: string; value: string }[];
  notes: string[];
  caution: string | null;
  muscles: PdfMuscles | null;
};
export type PdfBlock = PdfTable | PdfParagraph | PdfChecklist | PdfStats | PdfBars | PdfWeekGrid | PdfRecipe | PdfShares | PdfBodyMap | PdfExercise;
/**
 * `newPage`: the section starts on a page of its own, to print it alone, with its title in a band.
 * `landscape`: that page lies on its side.
 */
export type PdfSection = { title: string; subtitle?: string; blocks: PdfBlock[]; newPage?: boolean; landscape?: boolean };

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

const listFormat = new Intl.ListFormat("es-ES", { type: "conjunction" });
/** «lunes, martes y jueves». */
export const formatList = (items: string[]) => listFormat.format(items);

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

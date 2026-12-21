import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Usa un color hexadecimal de 6 cifras, como #334155");

/** Colors of the PDF; each one can be overridden in config/pdf.json. */
const colorsSchema = z
  .object({
    /** Title band and table headers. */
    primary: hexColor,
    /** Section markers and the strongest text on the band. */
    primaryDark: hexColor,
    /** Text on the band and in table headers. */
    onPrimary: hexColor,
    text: hexColor,
    muted: hexColor,
    /** Page background, behind the cards. */
    background: hexColor,
    card: hexColor,
    border: hexColor,
    /** Background and text of a caution or a health note. */
    cautionBackground: hexColor,
    cautionText: hexColor,
  })
  .strict();
export type PdfColors = z.infer<typeof colorsSchema>;

/**
 * config/pdf.json, optional: the header of the PDFs (name, subtitle and logo) and its colors. Without
 * it, the PDFs carry only the document's title, in neutral colors. Keys starting with `_` are notes.
 */
export const pdfConfigSchema = z
  .object({
    brandName: z.string().trim().min(1).max(60).optional(),
    subtitle: z.string().trim().min(1).max(120).optional(),
    /** PNG or JPEG, relative to the folder of config/pdf.json or absolute. */
    logoPath: z.string().trim().min(1).max(300).optional(),
    colors: colorsSchema.partial().optional(),
  })
  .strict();

export type PdfTheme = { brandName: string | null; subtitle: string | null; logoPath: string | null; colors: PdfColors };

/** Neutral, without a brand: what a PDF looks like without config/pdf.json. */
export const DEFAULT_PDF_THEME: PdfTheme = {
  brandName: null,
  subtitle: null,
  logoPath: null,
  colors: {
    primary: "#334155",
    primaryDark: "#1E293B",
    onPrimary: "#FFFFFF",
    text: "#0F172A",
    muted: "#64748B",
    background: "#F1F5F9",
    card: "#FFFFFF",
    border: "#E2E8F0",
    cautionBackground: "#FAEEDA",
    cautionText: "#854F0B",
  },
};

export type PdfConfigLoad =
  | { ok: true; source: "file" | "default"; theme: PdfTheme }
  | { ok: false; reason: "invalid"; detail: string };

const LOGO_EXTENSION = /\.(png|jpe?g)$/i;

/** Reads config/pdf.json: absent, the neutral defaults; invalid, a clear error naming the field. */
export function loadPdfConfig(path: string): PdfConfigLoad {
  if (!existsSync(path)) return { ok: true, source: "default", theme: DEFAULT_PDF_THEME };
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (error) {
    return { ok: false, reason: "invalid", detail: `JSON no válido en ${path}: ${(error as Error).message}` };
  }
  const withoutNotes =
    raw !== null && typeof raw === "object" && !Array.isArray(raw)
      ? Object.fromEntries(Object.entries(raw).filter(([key]) => !key.startsWith("_")))
      : raw;
  const parsed = pdfConfigSchema.safeParse(withoutNotes);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((issue) => `${issue.path.join(".") || "archivo"}: ${issue.message}`);
    return { ok: false, reason: "invalid", detail: `${path} no es válido. ${issues.join("; ")}` };
  }
  const { brandName, subtitle, logoPath, colors } = parsed.data;
  let logo: string | null = null;
  if (logoPath !== undefined) {
    if (!LOGO_EXTENSION.test(logoPath)) {
      return { ok: false, reason: "invalid", detail: `logoPath: el logotipo tiene que ser PNG o JPEG (${logoPath})` };
    }
    logo = resolve(dirname(path), logoPath);
    if (!existsSync(logo)) return { ok: false, reason: "invalid", detail: `logoPath: no existe ${logoPath} (buscado en ${logo})` };
  }
  return {
    ok: true,
    source: "file",
    theme: {
      brandName: brandName ?? null,
      subtitle: subtitle ?? null,
      logoPath: logo,
      colors: { ...DEFAULT_PDF_THEME.colors, ...colors },
    },
  };
}

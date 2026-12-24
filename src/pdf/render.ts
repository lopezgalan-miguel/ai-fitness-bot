import { Document, Ellipse, Image, Line, Page, Path, renderToBuffer, StyleSheet, Svg, Text, View, type DocumentProps, type TextProps } from "@react-pdf/renderer";
import { createElement as h, type ReactElement } from "react";
import { MUSCLE_SHAPES, SILHOUETTE, type BodyShape, type BodySide } from "./body-map.ts";
import { DEFAULT_PDF_THEME, type PdfTheme } from "./config.ts";
import type {
  PdfBars,
  PdfBlock,
  PdfBodyMap,
  PdfChecklist,
  PdfDocumentModel,
  PdfExercise,
  PdfMuscles,
  PdfParagraph,
  PdfRecipe,
  PdfSection,
  PdfShares,
  PdfStat,
  PdfStats,
  PdfTable,
  PdfWeekGrid,
} from "./document.ts";
import { buildDietDocument, type DietPdfData } from "./templates/diet.ts";
import { buildRoutineDocument, type RoutinePdfData } from "./templates/routine.ts";

export type PdfTemplate = "diet" | "training";
export type PdfData = { diet: DietPdfData; training: RoutinePdfData };

/** The content of a PDF from its template and data, by code. */
export function buildDocument<T extends PdfTemplate>(template: T, data: PdfData[T]): PdfDocumentModel {
  return template === "diet" ? buildDietDocument(data as DietPdfData) : buildRoutineDocument(data as RoutinePdfData);
}

/** Renders a plan's PDF with one of the two templates: the diet or the routine. */
export async function renderPdf<T extends PdfTemplate>(template: T, data: PdfData[T], theme: PdfTheme = DEFAULT_PDF_THEME): Promise<Uint8Array> {
  return renderDocument(buildDocument(template, data), theme);
}

/** Lays out a document model in A4 and returns the PDF file. */
export async function renderDocument(model: PdfDocumentModel, theme: PdfTheme = DEFAULT_PDF_THEME): Promise<Uint8Array> {
  const buffer = await renderToBuffer(documentElement(model, theme));
  return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
}

// The standard PDF fonts (Helvetica) draw WinAnsi only: Latin-1 plus a few signs. Anything else (an
// emoji in a note written by the model, «≥»…) would come out garbled, so it is dropped.
const WIN_ANSI_EXTRA = "€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ";
export function pdfSafe(text: string): string {
  let out = "";
  for (const char of text) {
    const code = char.codePointAt(0) ?? 0;
    if (char === "\n" || (code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff) || WIN_ANSI_EXTRA.includes(char)) out += char;
  }
  return out.replace(/ {2,}/g, " ");
}

function stylesOf({ colors }: PdfTheme) {
  return StyleSheet.create({
    page: {
      backgroundColor: colors.background,
      paddingTop: 28,
      paddingBottom: 64,
      paddingHorizontal: 32,
      fontFamily: "Helvetica",
      fontSize: 9,
      color: colors.text,
    },
    band: {
      backgroundColor: colors.primary,
      borderRadius: 10,
      paddingVertical: 18,
      paddingHorizontal: 22,
      marginBottom: 12,
      flexDirection: "row",
      alignItems: "center",
    },
    bandText: { flex: 1 },
    brand: { color: colors.onPrimary, fontSize: 9, fontWeight: "bold", letterSpacing: 0.8, marginBottom: 4 },
    title: { color: colors.onPrimary, fontWeight: "bold", fontSize: 24, letterSpacing: -0.5 },
    subtitle: { color: colors.onPrimary, fontSize: 10, marginTop: 4 },
    logo: { width: 56, height: 56, objectFit: "contain", marginLeft: 12 },
    meta: {
      backgroundColor: colors.card,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: colors.border,
      paddingVertical: 10,
      paddingHorizontal: 14,
      marginBottom: 6,
      flexDirection: "row",
      flexWrap: "wrap",
    },
    metaItem: { width: "33.33%", paddingVertical: 3, paddingRight: 8 },
    metaLabel: { fontSize: 7, fontWeight: "bold", color: colors.muted, letterSpacing: 0.5, marginBottom: 2 },
    metaValue: { fontSize: 10, fontWeight: "bold", color: colors.text },
    sectionHeader: { flexDirection: "row", alignItems: "center", marginTop: 12, marginBottom: 8 },
    sectionDot: { width: 9, height: 9, borderRadius: 4.5, backgroundColor: colors.primaryDark, marginRight: 7 },
    sectionTitle: { fontWeight: "bold", fontSize: 13, color: colors.text },
    card: {
      backgroundColor: colors.card,
      borderRadius: 8,
      borderWidth: 1,
      borderColor: colors.border,
      marginBottom: 8,
      overflow: "hidden",
    },
    cardTitle: { fontWeight: "bold", fontSize: 10, paddingVertical: 6, paddingHorizontal: 8, color: colors.text },
    headerRow: { flexDirection: "row", backgroundColor: colors.primary },
    headerCell: { color: colors.onPrimary, fontWeight: "bold", fontSize: 8, paddingVertical: 5, paddingHorizontal: 6 },
    row: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border },
    totalRow: { backgroundColor: colors.background },
    cautionRow: { backgroundColor: colors.cautionBackground },
    cell: { paddingVertical: 4, paddingHorizontal: 6, fontSize: 8.5 },
    bold: { fontWeight: "bold" },
    cautionText: { color: colors.cautionText },
    paragraph: { fontSize: 9.5, lineHeight: 1.4, marginBottom: 6 },
    muted: { color: colors.muted },
    cautionBox: {
      backgroundColor: colors.cautionBackground,
      color: colors.cautionText,
      borderRadius: 8,
      paddingVertical: 7,
      paddingHorizontal: 10,
    },
    checkItem: { flexDirection: "row", alignItems: "center", borderTopWidth: 1, borderTopColor: colors.border, paddingVertical: 5, paddingHorizontal: 8 },
    checkBox: { width: 9, height: 9, borderWidth: 1, borderColor: colors.text, marginRight: 8 },
    checkLabel: { flex: 1, fontSize: 9.5 },
    checkDetail: { fontSize: 9.5, fontWeight: "bold" },
    stats: { flexDirection: "row", gap: 8, marginBottom: 8 },
    stat: { flex: 1, backgroundColor: colors.card, borderRadius: 10, borderWidth: 1, borderColor: colors.border, padding: 12 },
    statStrong: { backgroundColor: colors.primary, borderColor: colors.primary },
    statLabel: { fontSize: 8, fontWeight: "bold", color: colors.muted, marginBottom: 6 },
    statRow: { flexDirection: "row", alignItems: "baseline" },
    statValue: { fontSize: 22, fontWeight: "bold", color: colors.text },
    statUnit: { fontSize: 10, color: colors.muted, marginLeft: 4 },
    statNote: { fontSize: 8, color: colors.muted, marginTop: 4 },
    onPrimary: { color: colors.onPrimary },
    badgeRow: { flexDirection: "row", marginTop: 6 },
    badge: { borderRadius: 9, paddingVertical: 3, paddingHorizontal: 9, fontSize: 8, fontWeight: "bold" },
    bar: { paddingHorizontal: 12, paddingBottom: 10 },
    barHead: { flexDirection: "row", alignItems: "baseline", marginBottom: 5 },
    barName: { fontSize: 9.5, fontWeight: "bold", marginRight: 6 },
    barDetail: { fontSize: 9.5 },
    barTrack: { height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: "hidden" },
    barFill: { height: 8, borderRadius: 4 },
    pageBand: { backgroundColor: colors.primary, borderRadius: 8, paddingVertical: 11, paddingHorizontal: 16, marginBottom: 12 },
    pageTitle: { color: colors.onPrimary, fontWeight: "bold", fontSize: 18 },
    pageSubtitle: { color: colors.onPrimary, fontSize: 10, marginTop: 4 },
    gridRow: { flexDirection: "row", borderTopWidth: 1, borderTopColor: colors.border },
    gridHeader: { flex: 1, color: colors.onPrimary, fontWeight: "bold", fontSize: 9, paddingVertical: 6, paddingHorizontal: 6 },
    gridLabel: { width: 62, paddingVertical: 6, paddingHorizontal: 6, fontSize: 8.5, fontWeight: "bold", backgroundColor: colors.background },
    gridCell: { flex: 1, paddingVertical: 6, paddingHorizontal: 6, borderLeftWidth: 1, borderLeftColor: colors.border },
    gridItem: { fontSize: 8, lineHeight: 1.2, marginBottom: 3 },
    recipeHead: { flexDirection: "row", alignItems: "center", paddingTop: 10, paddingHorizontal: 12, paddingBottom: 6 },
    recipeTitle: { fontSize: 12, fontWeight: "bold", marginRight: 8 },
    recipeWhen: { flex: 1, fontSize: 9, color: colors.muted },
    recipeBody: { flexDirection: "row", paddingHorizontal: 12, paddingBottom: 12 },
    recipeItems: { width: "42%", paddingRight: 14 },
    recipeItem: { fontSize: 9, lineHeight: 1.3, marginBottom: 3 },
    recipeText: { flex: 1, fontSize: 10, lineHeight: 1.45 },
    legend: { flexDirection: "row", paddingHorizontal: 12, paddingBottom: 10 },
    legendItem: { flexDirection: "row", alignItems: "center", marginRight: 14 },
    legendMark: { width: 9, height: 9, borderRadius: 2, marginRight: 5 },
    legendText: { fontSize: 9 },
    shareRows: { paddingBottom: 6 },
    shareRow: { flexDirection: "row", alignItems: "center", paddingHorizontal: 12, paddingVertical: 5 },
    shareLabel: { width: 84, fontSize: 9.5 },
    shareTrack: { flex: 1, flexDirection: "row", gap: 2, height: 11 },
    sharePart: { height: 11, borderRadius: 2 },
    shareDetail: { fontSize: 9.5, textAlign: "right" },
    bodyMap: { flexDirection: "row", alignItems: "center", paddingVertical: 8, paddingHorizontal: 16 },
    bodyMapText: { flex: 1, marginLeft: 22 },
    bodyMapLabel: { fontSize: 11, fontWeight: "bold", marginTop: 3, marginBottom: 10 },
    exercise: { flexDirection: "row", paddingVertical: 8, paddingHorizontal: 12 },
    exerciseNumber: { width: 22, fontSize: 16, fontWeight: "bold", color: colors.muted },
    exerciseBody: { flex: 1 },
    exerciseHead: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline" },
    exerciseTitle: { fontSize: 12.5, fontWeight: "bold", marginRight: 8 },
    exerciseTags: { fontSize: 8.5, color: colors.muted },
    figures: { flexDirection: "row", marginTop: 7 },
    figure: { marginRight: 22 },
    figureValue: { fontSize: 14, fontWeight: "bold" },
    figureLabel: { fontSize: 7.5, color: colors.muted, marginBottom: 3 },
    exerciseNote: { fontSize: 9, lineHeight: 1.3, marginTop: 5 },
    exerciseCaution: { fontSize: 9, lineHeight: 1.35, marginTop: 5, paddingVertical: 3, paddingHorizontal: 7, borderRadius: 4, backgroundColor: colors.cautionBackground, color: colors.cautionText },
    figureBox: { flexDirection: "row", gap: 6 },
    footer: { position: "absolute", left: 32, right: 32, bottom: 18, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 5 },
    footerNotice: { fontSize: 6.5, color: colors.muted, lineHeight: 1.3 },
    footerLine: { flexDirection: "row", justifyContent: "space-between", marginTop: 3 },
    footerText: { fontSize: 7, color: colors.muted },
  });
}
type Styles = ReturnType<typeof stylesOf>;

const text = (style: TextProps["style"], value: string, key?: string | number) => h(Text, { style, key }, pdfSafe(value));

function table(styles: Styles, block: PdfTable, key: number): ReactElement {
  const width = (i: number) => ({ width: `${block.columns[i]?.width ?? 0}%`, textAlign: block.columns[i]?.align ?? "left" });
  return h(
    View,
    { key, style: styles.card, wrap: splits(block) },
    block.title === undefined ? null : text(styles.cardTitle, block.title),
    h(
      View,
      { style: styles.headerRow },
      block.columns.map((column, i) => text([styles.headerCell, width(i)], column.header, i)),
    ),
    block.rows.map((row, r) =>
      h(
        View,
        {
          key: r,
          wrap: false,
          style: [styles.row, ...(row.style === "total" ? [styles.totalRow] : row.style === "caution" ? [styles.cautionRow] : [])],
        },
        row.cells.map((cell, i) =>
          text(
            [
              styles.cell,
              width(i),
              ...(row.style === "total" ? [styles.bold] : []),
              ...(row.style === "caution" ? [styles.cautionText] : []),
            ],
            cell,
            i,
          ),
        ),
      ),
    ),
  );
}

function checklist(styles: Styles, block: PdfChecklist, key: number): ReactElement {
  return h(
    View,
    { key, style: styles.card, wrap: splits(block) },
    text(styles.cardTitle, block.title),
    block.items.map((item, i) =>
      h(View, { key: i, style: styles.checkItem, wrap: false }, h(View, { style: styles.checkBox }), text(styles.checkLabel, item.label), text(styles.checkDetail, item.detail)),
    ),
  );
}

function paragraph(styles: Styles, block: PdfParagraph, key: number): ReactElement {
  const style = block.style === "caution" ? [styles.paragraph, styles.cautionBox] : block.style === "muted" ? [styles.paragraph, styles.muted] : [styles.paragraph];
  return text(style, block.text, key);
}

/** Background and text of a badge: a meaning, so the theme does not change them. */
const TONES = {
  good: { backgroundColor: "#E1F5EE", color: "#0F6E56" },
  warning: { backgroundColor: "#FAEEDA", color: "#854F0B" },
  bad: { backgroundColor: "#FCEBEB", color: "#A32D2D" },
  info: { backgroundColor: "#E6F1FB", color: "#185FA5" },
} as const;

function stat(styles: Styles, item: PdfStat, key: number): ReactElement {
  const on = item.strong === true ? [styles.onPrimary] : [];
  return h(
    View,
    { key, style: [styles.stat, ...(item.strong === true ? [styles.statStrong] : [])] },
    text([styles.statLabel, ...on], item.label),
    h(View, { style: styles.statRow }, text([styles.statValue, ...on], item.value), item.unit === undefined ? null : text([styles.statUnit, ...on], item.unit)),
    item.badge === undefined ? null : h(View, { style: styles.badgeRow }, text([styles.badge, TONES[item.badge.tone]], item.badge.text.toLocaleUpperCase("es-ES"))),
    item.note === undefined ? null : text([styles.statNote, ...on], item.note),
  );
}

const stats = (styles: Styles, block: PdfStats, key: number) =>
  h(View, { key, style: styles.stats, wrap: false }, block.items.map((item, i) => stat(styles, item, i)));

function bars(styles: Styles, theme: PdfTheme, block: PdfBars, key: number): ReactElement {
  const fills = [theme.colors.primary, theme.colors.muted];
  return h(
    View,
    { key, style: styles.card, wrap: false },
    text(styles.cardTitle, block.title),
    block.items.map((item, i) =>
      h(
        View,
        { key: i, style: styles.bar },
        h(View, { style: styles.barHead }, text(styles.barName, item.name), text(styles.barDetail, item.detail)),
        h(
          View,
          { style: styles.barTrack },
          h(View, { style: [styles.barFill, { width: `${Math.max(0, Math.min(100, item.pct))}%`, backgroundColor: fills[i % fills.length] }] }),
        ),
        item.note === undefined ? null : text(styles.statNote, item.note),
      ),
    ),
  );
}

/** The series of a bar, in fixed order. Checked for color blindness on white; each one also has its name in a legend. */
const SERIES = ["#257de0", "#f47230", "#00b894"] as const;

function shares(styles: Styles, block: PdfShares, key: number): ReactElement {
  const color = (i: number) => SERIES[i % SERIES.length]!;
  const detail = { width: block.series.length > 1 ? 104 : 34 };
  return h(
    View,
    { key, style: styles.card, wrap: false },
    block.title === undefined ? null : text([styles.cardTitle, { paddingHorizontal: 12, paddingTop: 10 }], block.title),
    block.series.length < 2
      ? null
      : h(
          View,
          { style: styles.legend },
          block.series.map((name, i) =>
            h(View, { key: i, style: styles.legendItem }, h(View, { style: [styles.legendMark, { backgroundColor: color(i) }] }), text(styles.legendText, name)),
          ),
        ),
    h(
      View,
      { style: [styles.shareRows, ...(block.title === undefined ? [{ paddingTop: 6 }] : [])] },
      block.rows.map((row, r) => {
        const bold = row.strong === true ? [styles.bold] : [];
        return h(
          View,
          { key: r, style: styles.shareRow },
          text([styles.shareLabel, ...bold], row.label),
          h(
            View,
            { style: styles.shareTrack },
            // A lone bar is as long as its figure; the parts of a whole share the track, gaps included.
            row.parts.map((part, i) =>
              h(View, { key: i, style: [styles.sharePart, row.parts.length === 1 ? { width: `${part}%` } : { flexGrow: part, flexBasis: 0 }, { backgroundColor: color(i) }] }),
            ),
          ),
          text([styles.shareDetail, detail, ...bold], row.detail),
        );
      }),
    ),
  );
}

/** A food and its amount in one run, so that they wrap together. */
const foodLine = (style: TextProps["style"], styles: Styles, label: string, detail: string, key: number) =>
  h(
    Text,
    { style, key, hyphenationCallback: (word: string) => [word] },
    `${pdfSafe(label)} `,
    // An amount never breaks between its figure and its unit.
    h(Text, { style: styles.bold }, pdfSafe(detail).replace(/(?<=\d) (?=g|ud)/g, "\u00a0")),
  );

/** Characters of a grid cell's line and lines of a page's cell, on the safe side: a taller row has to split. */
const GRID_LINE_CHARS = 18;
const GRID_MAX_LINES = 32;

function weekGrid(styles: Styles, block: PdfWeekGrid, key: number): ReactElement {
  const linesOf = (cell: PdfWeekGrid["rows"][number]["cells"][number]) =>
    cell.reduce((sum, { name, detail }) => sum + Math.ceil((name.length + detail.length + 1) / GRID_LINE_CHARS), 0);
  return h(
    View,
    { key, style: styles.card },
    // Fixed: a menu that needs a second page has its days on top there too.
    h(View, { style: styles.headerRow, fixed: true }, h(View, { style: { width: 62 } }), block.columns.map((column, i) => text(styles.gridHeader, column, i))),
    block.rows.map((row, r) =>
      h(
        View,
        { key: r, style: styles.gridRow, wrap: Math.max(...row.cells.map(linesOf)) > GRID_MAX_LINES },
        text(styles.gridLabel, row.label),
        row.cells.map((cell, c) => h(View, { key: c, style: styles.gridCell }, cell.map((item, i) => foodLine(styles.gridItem, styles, item.name, item.detail, i)))),
      ),
    ),
  );
}

function recipe(styles: Styles, block: PdfRecipe, key: number): ReactElement {
  return h(
    View,
    { key, style: styles.card, wrap: false },
    h(View, { style: styles.recipeHead }, text(styles.recipeTitle, block.title), text(styles.recipeWhen, block.when)),
    h(
      View,
      { style: styles.recipeBody },
      h(View, { style: block.text === null ? { flex: 1 } : styles.recipeItems }, block.items.map((item, i) => foodLine(styles.recipeItem, styles, item.label, item.detail, i))),
      block.text === null ? null : text(styles.recipeText, block.text),
    ),
  );
}

/** The body and its muscles: a meaning, so the theme does not change them. */
const BODY = { skin: "#D5DDE8", main: "#E4572E", secondary: "#F6B79F" } as const;

function shape(value: BodyShape, color: string, key: string): ReactElement {
  switch (value.kind) {
    case "ellipse":
      return h(Ellipse, { key, cx: value.cx, cy: value.cy, rx: value.rx, ry: value.ry, fill: color });
    case "limb":
      return h(Line, { key, x1: value.x1, y1: value.y1, x2: value.x2, y2: value.y2, stroke: color, strokeWidth: value.width, strokeLinecap: "round" });
    case "path":
      return h(Path, { key, d: value.d, fill: color });
  }
}

/** The body from both sides, with its muscles filled. */
function body(styles: Styles, muscles: PdfMuscles, height: number): ReactElement {
  const side = (name: BodySide) => {
    const fill = (groups: PdfMuscles["main"], color: string) =>
      groups.flatMap((group) => (MUSCLE_SHAPES[name][group] ?? []).map((value, i) => shape(value, color, `${group}${i}`)));
    return h(
      Svg,
      { key: name, viewBox: "0 0 100 200", width: height / 2, height },
      SILHOUETTE.map((value, i) => shape(value, BODY.skin, `s${i}`)),
      fill(muscles.secondary, BODY.secondary),
      fill(muscles.main, BODY.main),
    );
  };
  return h(View, { style: styles.figureBox }, side("front"), side("back"));
}

function bodyMap(styles: Styles, block: PdfBodyMap, key: number): ReactElement {
  const label = (name: string, color: string, groups: string) => [
    h(View, { key: name, style: styles.legendItem }, h(View, { style: [styles.legendMark, { backgroundColor: color }] }), text(styles.legendText, name)),
    text(styles.bodyMapLabel, groups, groups),
  ];
  return h(
    View,
    { key, style: [styles.card, styles.bodyMap], wrap: false },
    body(styles, block.muscles, 100),
    h(
      View,
      { style: styles.bodyMapText },
      ...label("Trabajo principal", BODY.main, block.mainLabel),
      ...(block.secondaryLabel === null ? [] : label("También ayudan", BODY.secondary, block.secondaryLabel)),
    ),
  );
}

function exercise(styles: Styles, block: PdfExercise, key: number): ReactElement {
  return h(
    View,
    { key, style: [styles.card, styles.exercise], wrap: false },
    block.number === null ? null : text(styles.exerciseNumber, String(block.number)),
    h(
      View,
      { style: styles.exerciseBody },
      h(
        View,
        { style: styles.exerciseHead },
        text(styles.exerciseTitle, block.title),
        block.tags.length === 0 ? null : text(styles.exerciseTags, block.tags.join(" · ")),
      ),
      h(
        View,
        { style: styles.figures },
        block.figures.map((item, i) => h(View, { key: i, style: styles.figure }, text(styles.figureLabel, item.label), text(styles.figureValue, item.value))),
      ),
      block.notes.map((note, i) => text(styles.exerciseNote, note, i)),
      block.caution === null ? null : text(styles.exerciseCaution, block.caution),
    ),
    block.muscles === null ? null : body(styles, block.muscles, 62),
  );
}

function blockElement(styles: Styles, theme: PdfTheme, block: PdfBlock, key: number): ReactElement {
  switch (block.kind) {
    case "table":
      return table(styles, block, key);
    case "checklist":
      return checklist(styles, block, key);
    case "stats":
      return stats(styles, block, key);
    case "bars":
      return bars(styles, theme, block, key);
    case "weekGrid":
      return weekGrid(styles, block, key);
    case "recipe":
      return recipe(styles, block, key);
    case "shares":
      return shares(styles, block, key);
    case "bodyMap":
      return bodyMap(styles, block, key);
    case "exercise":
      return exercise(styles, block, key);
    case "paragraph":
      return paragraph(styles, block, key);
  }
}

/** Blocks that may split across pages: long tables and lists. A short one moves whole to the next page. */
const MAX_UNSPLIT_ROWS = 25;
const splits = (block: PdfBlock) =>
  block.kind === "weekGrid" ||
  (block.kind === "table" && block.rows.length > MAX_UNSPLIT_ROWS) || (block.kind === "checklist" && block.items.length > MAX_UNSPLIT_ROWS);

function section(styles: Styles, theme: PdfTheme, value: PdfSection, key: number): ReactElement {
  const header =
    value.newPage === true
      ? h(View, { key: "header", style: styles.pageBand }, text(styles.pageTitle, value.title), value.subtitle === undefined ? null : text(styles.pageSubtitle, value.subtitle))
      : h(View, { key: "header", style: styles.sectionHeader }, h(View, { style: styles.sectionDot }), text(styles.sectionTitle, value.title));
  const blocks = value.blocks;
  // Runs of blocks that move to the next page together: the title never stays alone at the bottom of
  // a page (it goes with its first block), nor a closing paragraph at the top of the next one (it goes
  // with the block it closes), unless that block is long enough to split.
  const groups: { header: boolean; blocks: number[] }[] = blocks.map((_, i) => ({ header: i === 0, blocks: [i] }));
  if (groups.length === 0) groups.push({ header: true, blocks: [] });
  const last = blocks.length - 1;
  if (last >= 1 && blocks[last]!.kind === "paragraph" && !splits(blocks[last - 1]!)) {
    const closing = groups.pop()!;
    groups[groups.length - 1]!.blocks.push(...closing.blocks);
  }
  const elements = groups.flatMap((group, g) => {
    const children = [...(group.header ? [header] : []), ...group.blocks.map((i) => blockElement(styles, theme, blocks[i]!, i))];
    const first = group.blocks[0];
    // A lone block lays out as it is; a long first block lets its title go with it, splitting.
    if (children.length === 1 || (first !== undefined && splits(blocks[first]!))) return children;
    return [h(View, { key: `g${g}`, wrap: false }, ...children)];
  });
  return h(View, { key }, ...elements);
}

/** The sections of each sheet: one that asks for its own page starts another, and the next ones follow it there. */
function sheetsOf(sections: PdfSection[]): PdfSection[][] {
  const sheets: PdfSection[][] = [[]];
  for (const value of sections) {
    if (value.newPage === true) sheets.push([value]);
    else sheets.at(-1)!.push(value);
  }
  return sheets;
}

function documentElement(model: PdfDocumentModel, theme: PdfTheme): ReactElement<DocumentProps> {
  const styles = stylesOf(theme);
  const title = theme.brandName === null ? model.title : `${model.title} · ${theme.brandName}`;
  const cover = [
    h(
      View,
      { key: "band", style: styles.band },
      h(
        View,
        { style: styles.bandText },
        theme.brandName === null ? null : text(styles.brand, theme.brandName),
        text(styles.title, model.title),
        theme.subtitle === null ? null : text(styles.subtitle, theme.subtitle),
      ),
      theme.logoPath === null ? null : h(Image, { style: styles.logo, src: theme.logoPath }),
    ),
    h(
      View,
      { key: "meta", style: styles.meta },
      model.meta.map((item, i) =>
        h(View, { key: i, style: styles.metaItem }, text(styles.metaLabel, item.label.toLocaleUpperCase("es-ES")), text(styles.metaValue, item.value)),
      ),
    ),
  ];
  const footer = h(
    View,
    { key: "footer", style: styles.footer, fixed: true },
    text(styles.footerNotice, model.footer.notice),
    h(
      View,
      { style: styles.footerLine },
      text(styles.footerText, model.footer.label),
      h(Text, {
        style: styles.footerText,
        render: ({ pageNumber, totalPages }: { pageNumber: number; totalPages: number }) => `Página ${pageNumber} de ${totalPages}`,
      }),
    ),
  );
  return h(
    Document,
    { title: pdfSafe(title), language: "es-ES", creator: "ai-fitness-bot", producer: "ai-fitness-bot" },
    sheetsOf(model.sections).map((sections, i) =>
      h(
        Page,
        { key: i, size: "A4", orientation: sections[0]?.landscape === true ? "landscape" : "portrait", style: styles.page },
        i === 0 ? cover : null,
        sections.map((value, j) => section(styles, theme, value, j)),
        footer,
      ),
    ),
  );
}

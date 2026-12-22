import { inflateSync } from "node:zlib";

/**
 * The text a PDF of @react-pdf/renderer draws with its standard fonts, one line per text run: the
 * page streams are inflated with node:zlib and the hex strings of each `[…] TJ` are joined and read
 * as WinAnsi. Enough to check what a PDF says, not a parser: a run may hold part of a line, so
 * compare with `compact`.
 */
// WinAnsi differs from Latin-1 only in 0x80–0x9F.
const WIN_ANSI_80 = "€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008DŽ\u008F\u0090‘’“”•–—˜™š›œ\u009DžŸ";
const winAnsi = (byte: number) => (byte >= 0x80 && byte <= 0x9f ? WIN_ANSI_80[byte - 0x80]! : String.fromCharCode(byte));

/** Text without any whitespace, to find a phrase whatever the runs and line breaks. */
export const compact = (text: string) => text.replace(/\s+/g, "");

export function pdfText(pdf: Uint8Array): string {
  return pdfPageTexts(pdf).join("\n");
}

/** The text of each content stream that draws text: with @react-pdf/renderer, one per page, in order. */
export function pdfPageTexts(pdf: Uint8Array): string[] {
  const bytes = Buffer.from(pdf);
  const raw = bytes.toString("latin1");
  const pages: string[] = [];
  const streamStart = /stream\r?\n/g;
  for (let match = streamStart.exec(raw); match !== null; match = streamStart.exec(raw)) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    let content: string;
    try {
      content = inflateSync(bytes.subarray(start, end)).toString("latin1");
    } catch {
      continue;
    }
    const runs: string[] = [];
    for (const tj of content.matchAll(/\[([^\]]*)\]\s*TJ/g)) {
      const hex = [...tj[1]!.matchAll(/<([0-9a-fA-F]*)>/g)].map((m) => m[1]).join("");
      runs.push([...Buffer.from(hex, "hex")].map(winAnsi).join(""));
    }
    if (runs.length > 0) pages.push(runs.join("\n"));
  }
  return pages;
}

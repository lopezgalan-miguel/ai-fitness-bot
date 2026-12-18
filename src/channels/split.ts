export const TELEGRAM_MAX_LENGTH = 4096;

/** Splits a reply into Telegram-sized chunks, preferring paragraph, then line breaks. */
export function splitMessage(text: string, max: number = TELEGRAM_MAX_LENGTH): string[] {
  const chunks: string[] = [];
  let rest = text;
  while (rest.length > max) {
    let cut = rest.lastIndexOf("\n\n", max);
    let skip = 2;
    if (cut <= 0) {
      cut = rest.lastIndexOf("\n", max);
      skip = 1;
    }
    if (cut <= 0) {
      cut = max;
      skip = 0;
    }
    chunks.push(rest.slice(0, cut));
    rest = rest.slice(cut + skip);
  }
  chunks.push(rest);
  return chunks.filter((chunk) => chunk.trim() !== "");
}

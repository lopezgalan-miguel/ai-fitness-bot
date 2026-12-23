import type { BodySnapshot, ProgressSource } from "./progress-source.ts";

/** Every snapshot. The local date can be a day ahead of the UTC one. */
export const fullHistory = (progress: ProgressSource, now: Date): Promise<BodySnapshot[]> =>
  progress.getHistory(new Date(0), new Date(now.getTime() + 86_400_000));

export type Change = { from: number; to: number; change: number; since: string; until: string };

/** First and last value of one figure and its difference, or null with fewer than two. */
export function changeOf(history: BodySnapshot[], value: (snapshot: BodySnapshot) => number | undefined): Change | null {
  const points = history.flatMap((snapshot) => {
    const found = value(snapshot);
    return found === undefined ? [] : [{ date: snapshot.date, value: found }];
  });
  const [first, last] = [points[0], points.at(-1)];
  if (first === undefined || last === undefined || points.length < 2) return null;
  return { from: first.value, to: last.value, change: Math.round((last.value - first.value) * 10) / 10 || 0, since: first.date, until: last.date };
}

const es = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
export const signed = (value: number) => `${value > 0 ? "+" : ""}${es.format(value)}`;

const FIGURES = [
  ["Peso", "kg", (s: BodySnapshot) => s.weightKg],
  ["Cintura", "cm", (s: BodySnapshot) => s.perimetersCm?.waist],
  ["Cadera", "cm", (s: BodySnapshot) => s.perimetersCm?.hip],
  ["Grasa medida", "%", (s: BodySnapshot) => s.bodyFatPct],
] as const;

/** The evolution in lines, by code, for the agents. Empty without measurements. */
export function evolutionLines(history: BodySnapshot[]): string[] {
  return FIGURES.flatMap(([name, unit, value]) => {
    const last = history.findLast((snapshot) => value(snapshot) !== undefined);
    if (last === undefined) return [];
    const change = changeOf(history, value);
    const since = change === null ? "" : ` (${signed(change.change)} ${unit} desde el ${change.since})`;
    return [`- ${name}: ${es.format(value(last)!)} ${unit} el ${last.date}${since}.`];
  });
}

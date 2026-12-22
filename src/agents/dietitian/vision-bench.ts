// The vision benchmark (SPEC, phase 5): each model reads the photos of dishes the author weighed, and
// its estimate is compared with the scale. The kcal of both sides come from the same food lookup as
// the dietitian's, so the error is the model's: what it saw and how much it thought there was.
import { z } from "zod";
import { dishOutcome, summarizeVisionBench, type DishOutcome, type ErrorStats } from "../../domain/vision-bench.ts";
import type { FoodLookup } from "../../foods/lookup.ts";
import type { PhotoAnalysis, PhotoInput } from "./vision.ts";

const benchDishesSchema = z.object({
  dishes: z
    .array(
      z.object({
        /** File name inside the benchmark folder. */
        photo: z.string().min(1),
        caption: z.string().max(500).optional(),
        /** What the scale said, food by food, by the name the food list knows. */
        items: z.array(z.object({ name: z.string().min(1), grams: z.number().positive().max(2000) })).min(1),
      }),
    )
    .min(1),
});

export type BenchDish = z.infer<typeof benchDishesSchema>["dishes"][number];

export function parseBenchDishes(raw: unknown): { ok: true; dishes: BenchDish[] } | { ok: false; detail: string } {
  const parsed = benchDishesSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, detail: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ") };
  return { ok: true, dishes: parsed.data.dishes };
}

export type BenchOutcome = DishOutcome & { photo: string };

export type VisionBenchDeps = {
  analyze: (input: PhotoInput) => Promise<PhotoAnalysis>;
  lookup: FoodLookup;
  readPhoto: (file: string) => { data: Uint8Array; mediaType: string };
};

/** kcal per 100 g of the first food the lookup gives for a name, as the dietitian would start from. */
async function kcalOf(lookup: FoodLookup, name: string, englishQuery?: string): Promise<number | null> {
  const result = await lookup.lookup(englishQuery === undefined ? { name } : { name, englishQuery });
  return result.ok && result.candidates.length > 0 ? result.candidates[0]!.per100g.kcal : null;
}

export async function runVisionBench(
  deps: VisionBenchDeps,
  dishes: BenchDish[],
): Promise<{ ok: true; outcomes: BenchOutcome[]; failed: string[] } | { ok: false; error: string }> {
  // The scale's side first: a food the list does not know would spoil the run after paying for it.
  const real: { grams: number; kcalPer100g: number }[][] = [];
  for (const dish of dishes) {
    const portions = [];
    for (const item of dish.items) {
      const kcalPer100g = await kcalOf(deps.lookup, item.name);
      if (kcalPer100g === null) return { ok: false, error: `${dish.photo}: no encuentro «${item.name}» en la lista de alimentos.` };
      portions.push({ grams: item.grams, kcalPer100g });
    }
    real.push(portions);
  }
  const outcomes: BenchOutcome[] = [];
  const failed: string[] = [];
  for (const [index, dish] of dishes.entries()) {
    let analysis: PhotoAnalysis;
    try {
      const { data, mediaType } = deps.readPhoto(dish.photo);
      analysis = await deps.analyze({ image: data, mediaType, caption: dish.caption ?? "" });
    } catch (error) {
      failed.push(`${dish.photo}: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    if (analysis.kind !== "meal") {
      outcomes.push({ photo: dish.photo, kind: analysis.kind });
      continue;
    }
    const estimated = [];
    for (const item of analysis.items) estimated.push({ grams: item.grams, kcalPer100g: await kcalOf(deps.lookup, item.name, item.englishQuery) });
    outcomes.push({ photo: dish.photo, ...dishOutcome(real[index]!, estimated) });
  }
  return { ok: true, outcomes, failed };
}

const number = new Intl.NumberFormat("es-ES", { maximumFractionDigits: 1 });
const signed = (value: number) => (value > 0 ? `+${number.format(value)}` : number.format(value));
const stats = (s: ErrorStats | null, unit: string) =>
  s === null ? ["—", "—"] : [`${number.format(s.meanAbsError)} ${unit} (${number.format(s.meanAbsPercent)} %)`, `${signed(s.bias)} ${unit}`];

/** The results as Markdown: one summary row per model, then every dish. */
export function renderVisionBench(runs: { model: string; outcomes: BenchOutcome[]; failed: string[] }[]): string {
  const lines = [
    "| Modelo | Leídos como comida | Fallos | Error medio en gramos | Sesgo en gramos | Error medio en kcal | Sesgo en kcal | Alimentos no encontrados |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const run of runs) {
    const s = summarizeVisionBench(run.outcomes);
    const total = run.outcomes.length + run.failed.length;
    lines.push(
      `| ${run.model} | ${s.readAsMeal}/${total} | ${run.failed.length} | ${stats(s.grams, "g").join(" | ")} | ${stats(s.kcal, "kcal").join(" | ")} | ${s.unresolvedItems} |`,
    );
  }
  lines.push("", "| Modelo | Plato | Gramos reales | Gramos estimados | kcal reales | kcal estimadas |", "| --- | --- | --- | --- | --- | --- |");
  for (const run of runs) {
    for (const o of run.outcomes) {
      lines.push(
        o.kind === "meal"
          ? `| ${run.model} | ${o.photo} | ${number.format(o.realGrams)} | ${number.format(o.estimatedGrams)} | ${number.format(o.realKcal)} | ${number.format(o.estimatedKcal)} |`
          : `| ${run.model} | ${o.photo} | — | no lo leyó como comida (${o.kind}) | — | — |`,
      );
    }
    for (const f of run.failed) lines.push(`| ${run.model} | ${f} | — | falló | — | — |`);
  }
  return `${lines.join("\n")}\n`;
}

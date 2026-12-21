import type { FoodNameTranslator } from "../agents/translator/agent.ts";
import type { Logger } from "../logger.ts";
import type { FoodsRepo } from "../storage/repos/foods-repo.ts";

export type TranslationDeps = { foods: FoodsRepo; translator: FoodNameTranslator; logger: Logger };

/** Foods per model call when translating the whole cache. */
export const TRANSLATION_BATCH_SIZE = 20;

async function translateBatch(deps: TranslationDeps, pending: { fdcId: number; name: string }[]): Promise<number> {
  if (pending.length === 0) return 0;
  let names: (string | null)[];
  try {
    names = await deps.translator.translate(pending.map((food) => food.name));
  } catch (error) {
    deps.logger.warn("food_translation_failed", { reason: "model", foods: pending.length, error: (error as Error).name });
    return 0;
  }
  const translated = pending.flatMap((food, i) => {
    const nameEs = names[i];
    return nameEs === null || nameEs === undefined ? [] : [{ fdcId: food.fdcId, nameEs }];
  });
  deps.foods.saveUsdaSpanishNames(translated);
  const missing = pending.length - translated.length;
  if (missing > 0) deps.logger.warn("food_translation_failed", { reason: "missing", foods: missing });
  return translated.length;
}

/**
 * Gives a Spanish name to the USDA foods among `fdcIds` that still lack one, in a single model call.
 * Never throws: a food the translation misses keeps its English name, and is tried again next time.
 */
export async function translateUsdaFoods(deps: TranslationDeps, fdcIds: number[]): Promise<number> {
  return translateBatch(deps, deps.foods.usdaWithoutSpanishName(fdcIds));
}

/**
 * Translates every cached USDA food without a Spanish name (caches from before the translator, or
 * earlier failures), in batches. Meant to run in the background at start: it never throws.
 */
export async function translateCachedUsdaFoods(
  deps: TranslationDeps,
  batchSize: number = TRANSLATION_BATCH_SIZE,
): Promise<{ pending: number; translated: number }> {
  let pending: { fdcId: number; name: string }[] = [];
  let translated = 0;
  try {
    pending = deps.foods.usdaWithoutSpanishName();
    for (let i = 0; i < pending.length; i += batchSize) translated += await translateBatch(deps, pending.slice(i, i + batchSize));
  } catch (error) {
    deps.logger.error("food_translation_backfill_failed", { detail: (error as Error).message });
  }
  deps.logger.info("food_translation_backfill", { pending: pending.length, translated });
  return { pending: pending.length, translated };
}

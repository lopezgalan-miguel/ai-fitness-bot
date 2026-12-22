import type { FoodNameTranslator } from "../agents/translator/agent.ts";
import { parseFoodRef, type Food, type FoodRef } from "../domain/foods.ts";
import type { Logger } from "../logger.ts";
import type { FoodsRepo } from "../storage/repos/foods-repo.ts";
import type { OffClient } from "./off.ts";
import { translateUsdaFoods } from "./translation.ts";
import { fillUsdaUnitWeights } from "./units.ts";
import type { UsdaClient } from "./usda.ts";

export type LookupQuery = {
  /** Name in Spanish, as the user says it: matched against the author's own foods. */
  name: string;
  /** English search for USDA, raw or cooked stated (the model translates). */
  englishQuery?: string;
  /** Barcode of a packaged product, for Open Food Facts. */
  barcode?: string;
};

export type LookupResult =
  | { ok: true; from: "own" | "cache" | "usda" | "off"; candidates: Food[] }
  | { ok: true; candidates: []; note: string }
  | { ok: false; error: string };

const NOT_FOUND =
  "No encontrado en los alimentos propios ni en las fuentes externas. Pide el dato al usuario y guárdalo con " +
  "add_food (origin user) o, solo como último recurso, guarda una estimación con add_food (origin estimated).";

/**
 * Nutrition values come from data, never from the model, in this order: the author's own foods,
 * earlier lookups (by barcode, by Spanish name, by English search), then the external API for the
 * kind of food. A repeated food never hits the API again, however the model words the search.
 * USDA candidates reach the dietitian with their Spanish name: those still without one are
 * translated first (in English if the translation fails, to try again next time). Their portions are
 * read once too, for the weight of one piece of a food counted by units (an egg).
 */
export function createLookup(deps: {
  foods: FoodsRepo;
  usda: UsdaClient | null;
  off: OffClient | null;
  /** Without it, USDA names stay in English. */
  translator?: FoodNameTranslator | null;
  logger: Logger;
}) {
  const { foods, usda, off, logger } = deps;
  const translator = deps.translator ?? null;
  const resolve = (refs: FoodRef[]) => refs.map((ref) => foods.getByRef(ref)).filter((f): f is Food => f !== null);
  const resolveInSpanish = async (refs: FoodRef[]) => {
    const fdcIds = refs.map(parseFoodRef).flatMap((ref) => (ref?.source === "usda" ? [Number(ref.id)] : []));
    if (translator !== null) await translateUsdaFoods({ foods, translator, logger }, fdcIds);
    if (usda !== null) await fillUsdaUnitWeights({ foods, usda, logger }, fdcIds);
    return resolve(refs);
  };

  return {
    async lookup(query: LookupQuery): Promise<LookupResult> {
      const own = foods.findOwn(query.name);
      if (own.length) return { ok: true, from: "own", candidates: own };

      if (query.barcode) {
        const cached = foods.getByRef(`off:${query.barcode}`);
        if (cached) return { ok: true, from: "cache", candidates: [cached] };
        if (off) {
          const result = await off.product(query.barcode);
          if (!result.ok) return result;
          if (result.food) {
            foods.saveOff(result.food);
            logger.info("food_fetched", { source: "off" });
            return { ok: true, from: "off", candidates: resolve([`off:${result.food.barcode}`]) };
          }
        }
      }

      // Only generic foods (USDA) are remembered by name: a barcode names one brand's product.
      const named = foods.getNameRefs(query.name);
      if (named) {
        const candidates = await resolveInSpanish(named);
        if (candidates.length) return { ok: true, from: "cache", candidates };
      }

      const search = query.englishQuery ?? query.name;
      const cachedRefs = foods.getCachedSearch("usda", search);
      if (cachedRefs?.length) {
        foods.saveNameRefs(query.name, cachedRefs);
        return { ok: true, from: "cache", candidates: await resolveInSpanish(cachedRefs) };
      }
      // `[]` is a search already made that found nothing: it must not call the API again,
      // so this checks for "never searched" (null), not for an empty result.
      if (!cachedRefs && usda) {
        const result = await usda.search(search);
        if (!result.ok) return result;
        foods.saveUsda(result.foods);
        const refs = result.foods.map((food) => `usda:${food.fdcId}` as const);
        foods.saveSearch("usda", search, refs);
        logger.info("food_fetched", { source: "usda", results: refs.length });
        if (refs.length) {
          foods.saveNameRefs(query.name, refs);
          return { ok: true, from: "usda", candidates: await resolveInSpanish(refs) };
        }
      }
      return { ok: true, candidates: [], note: NOT_FOUND };
    },
  };
}

export type FoodLookup = ReturnType<typeof createLookup>;

import type { Logger } from "../logger.ts";
import type { FoodsRepo } from "../storage/repos/foods-repo.ts";
import type { UsdaClient } from "./usda.ts";

export type UnitDeps = { foods: FoodsRepo; usda: UsdaClient; logger: Logger };

/**
 * Reads the portions of the USDA foods among `fdcIds` never checked, and stores the weight of one
 * piece (or that there is none). Never throws: at the first failure it stops, and those left are
 * tried again next time. Returns how many it checked.
 */
export async function fillUsdaUnitWeights(deps: UnitDeps, fdcIds?: number[]): Promise<number> {
  let checked = 0;
  for (const fdcId of deps.foods.usdaWithoutUnitCheck(fdcIds)) {
    let result: Awaited<ReturnType<UsdaClient["unitWeight"]>>;
    try {
      result = await deps.usda.unitWeight(fdcId);
    } catch (error) {
      result = { ok: false, error: (error as Error).message };
    }
    if (!result.ok) {
      deps.logger.warn("food_units_failed", { error: result.error });
      break;
    }
    deps.foods.saveUsdaUnitWeight(fdcId, result.unitWeightG);
    checked += 1;
  }
  return checked;
}

/** Checks every cached USDA food from before the units (or an earlier failure). Meant for the start: never throws. */
export async function fillCachedUsdaUnitWeights(deps: UnitDeps): Promise<{ pending: number; checked: number }> {
  let pending = 0;
  let checked = 0;
  try {
    pending = deps.foods.usdaWithoutUnitCheck().length;
    checked = await fillUsdaUnitWeights(deps);
  } catch (error) {
    deps.logger.error("food_units_backfill_failed", { detail: (error as Error).message });
  }
  deps.logger.info("food_units_backfill", { pending, checked });
  return { pending, checked };
}

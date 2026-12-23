import { BodyProgressSource } from "../../../progress/body-source.ts";
import { MeasurementsRepo } from "../../../storage/repos/measurements-repo.ts";
import { DAYS, type DietPlan } from "../../../domain/diet.ts";
import { createLookup } from "../../../foods/lookup.ts";
import { createPriceResolver } from "../../../foods/prices.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { FoodPricesRepo } from "../../../storage/repos/food-prices-repo.ts";
import { FoodsRepo } from "../../../storage/repos/foods-repo.ts";
import { GoalPhasesRepo } from "../../../storage/repos/goal-phases-repo.ts";
import { GoalsRepo } from "../../../storage/repos/goals-repo.ts";
import { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { PricesRepo } from "../../../storage/repos/prices-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import type { DietitianToolDeps } from "../tools/index.ts";

export const USER_ID = 111111111;
export const TODAY = new Date("2026-01-15T10:00:00Z");

/**
 * Fictitious woman, 33 on 2026-01-15, 61 kg, 168 cm, moderate activity, maintenance phase:
 * 2162 kcal, 122 g protein, 283 g carbs, 60 g fat (see tests/domain/nutrition.test.ts).
 * "Mezcla de prueba" is made so that 1000 g a day hits those targets exactly.
 */
export function dietFixture(opts: { smartGoal?: boolean; phases?: boolean } = {}) {
  const db = openDatabase(":memory:");
  const lines: string[] = [];
  const profiles = new ProfileRepo(db, USER_ID);
  profiles.save({
    goal: "Ganar fuerza",
    experience: "beginner",
    trainingDays: ["mon", "thu"],
    equipment: ["mancuernas"],
    foodPreferences: ["legumbres"],
    sex: "F",
    birthDate: "1992-04-10",
    heightCm: 168,
    weightKg: 61,
    activityLevel: "moderate",
    foodExclusions: ["cerdo"],
    weeklyFoodBudgetEur: 60,
    hasDietedBefore: false,
  });
  const goalPhases = new GoalPhasesRepo(db, USER_ID);
  if (opts.phases !== false) {
    goalPhases.save({ finalGoal: "Ganar fuerza", phases: [{ name: "Recomposición", focus: "Fuerza", energy: "maintenance" }] });
  }
  const goals = new GoalsRepo(db, USER_ID);
  if (opts.phases !== false && opts.smartGoal !== false) {
    const id = goals.propose({ agent: "manager", phaseIndex: 0, metric: "peso", startValue: 61, targetValue: 60, unit: "kg", deadline: "2026-04-01" }, TODAY);
    goals.activate(id, TODAY);
  }
  const foods = new FoodsRepo(db, USER_ID);
  foods.upsertSeed([
    {
      name: "Mezcla de prueba",
      aliases: [],
      per100g: { kcal: 216.2, proteinG: 12.2, carbsG: 28.3, fatG: 6 },
      pricePerKg: 2,
      exchangeGroup: "mezclas",
      shopSection: "Despensa",
    },
    {
      name: "Mezcla alternativa",
      aliases: [],
      per100g: { kcal: 200, proteinG: 11, carbsG: 27, fatG: 5.5 },
      pricePerKg: 1.5,
      exchangeGroup: "mezclas",
    },
    { name: "Mezcla de cerdo", aliases: [], per100g: { kcal: 230, proteinG: 13, carbsG: 25, fatG: 8 }, exchangeGroup: "mezclas" },
  ]);
  const logger = createLogger("info", (line) => lines.push(line));
  const foodPrices = new FoodPricesRepo(db, USER_ID);
  const deps: DietitianToolDeps = {
    webSearch: null,
    profiles,
    goalPhases,
    goals,
    foods,
    plans: new PlansRepo(db, USER_ID),
    meals: new MealsRepo(db, USER_ID),
    progress: new BodyProgressSource(new MeasurementsRepo(db, USER_ID)),
    lookup: createLookup({ foods, usda: null, off: null, logger }),
    prices: createPriceResolver({ prices: new PricesRepo(db, USER_ID), saved: foodPrices, source: null }),
    foodPrices,
    criteria: TEST_CRITERIA,
    // One invented food fills the whole week in these tests: the frequencies have their own in food-rules.test.ts.
    foodRules: null,
    logger,
    timezone: "Europe/Madrid",
    now: () => TODAY,
  };
  return { db, deps, lines };
}

export const mixRef = "own:1";

export function weekOf(grams: number, ref = mixRef): DietPlan {
  return { days: DAYS.map((day) => ({ day, meals: [{ name: "Todo el día", items: [{ food: ref, grams }] }] })) };
}

import type { PlanShopping } from "../../src/foods/shopping.ts";
import { buildShoppingList, DAYS, estimateCost, type DietPlan } from "../../src/domain/diet.ts";
import type { Food } from "../../src/domain/foods.ts";
import type { Exercise, RoutinePlan } from "../../src/domain/training.ts";
import type { StoredDietPlan } from "../../src/agents/dietitian/tools/index.ts";
import type { StoredRoutinePlan } from "../../src/agents/trainer/tools/index.ts";
import type { StoredPlan } from "../../src/storage/repos/plans-repo.ts";

/** Thursday 15 January 2026, 13:00 in Madrid. */
export const GENERATED_AT = new Date("2026-01-15T12:00:00Z");
export const GENERATED_ES = "15 de enero de 2026 a las 13:00";

const food = (ref: string, name: string, per100g: Food["per100g"], extra: Partial<Food> = {}): Food => ({
  ref: ref as Food["ref"],
  source: "own",
  name,
  sourceName: null,
  sourceUrl: null,
  unitWeightG: null,
  aliases: [],
  per100g,
  pricePerKg: null,
  exchangeGroup: null,
  foodGroup: null,
  foodFamily: null,
  shopSection: null,
  rawFood: null,
  openPricesCategory: null,
  origin: "seed",
  barcode: null,
  quantityG: null,
  ...extra,
});

/** Fictitious foods: rice bought raw for the cooked one, chicken with a price, oil without one. */
export const rawRice = food("own:1", "Arroz blanco", { kcal: 350, proteinG: 7, carbsG: 78, fatG: 1 }, { shopSection: "Despensa", pricePerKg: 1.5 });
export const cookedRice = food("own:2", "Arroz cocido", { kcal: 140, proteinG: 2.8, carbsG: 31.2, fatG: 0.4 }, {
  rawFood: { name: "Arroz blanco", cookedYield: 2.5 },
});
export const chicken = food("own:3", "Pechuga de pollo", { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 }, {
  shopSection: "Carnicería",
  pricePerKg: 7,
});
export const oil = food("own:4", "Aceite de oliva", { kcal: 900, proteinG: 0, carbsG: 0, fatG: 100 }, { shopSection: "Despensa" });
export const FOODS = new Map([rawRice, cookedRice, chicken, oil].map((f) => [f.ref, f]));

/** Every day: cooked rice 250 g at lunch, chicken 300 g and oil 30 g at dinner. */
export const DIET: DietPlan = {
  days: DAYS.map((day) => ({
    day,
    meals: [
      { name: "Comida", items: [{ food: "own:2", grams: 250 }] },
      { name: "Cena", items: [{ food: "own:3", grams: 300 }, { food: "own:4", grams: 30 }] },
    ],
  })),
  notes: "Bebe agua a lo largo del día.",
};

export const dietStoredPlan = (content: Partial<StoredDietPlan> = {}): StoredPlan => ({
  id: 12,
  type: "diet",
  version: 3,
  status: "active",
  content: {
    plan: DIET,
    targets: { targetKcal: 1500, proteinG: 110, carbsG: 80, fatG: 45 },
    phase: "Recomposición",
    ...content,
  } satisfies StoredDietPlan,
  reason: "Primera dieta",
  createdAt: "2026-01-14T09:00:00.000Z",
  activatedAt: "2026-01-15T11:59:00.000Z",
  retiredAt: null,
});

/** The shopping list and cost of DIET, from the domain functions, with the fixture's prices. */
export function dietShopping(): PlanShopping {
  const sections = buildShoppingList(DIET, FOODS, (name) => [...FOODS.values()].find((f) => f.name === name) ?? null);
  const prices = new Map([...FOODS.values()].map((f) => [f.ref, f.pricePerKg]));
  return { sections, cost: estimateCost(sections, prices), webPrices: [] };
}

/** Fictitious routine: two fixed days, one exercise with a caution of the physio, and a boxing day. */
export const ROUTINE: RoutinePlan = {
  days: [
    {
      name: "Torso",
      weekday: "mon",
      exercises: [
        { exercise: "Press banca", sets: 4, repMin: 6, repMax: 8, rir: 2, notes: "Pausa de 2 s abajo" },
        { exercise: "Press militar", sets: 3, repMin: 8, repMax: 12, rir: 1.5, caution: "Rango corto, sin bloquear arriba" },
      ],
    },
    { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 5, repMin: 5, repMax: 5 }] },
    { name: "Boxeo", weekday: "sat", exercises: [], activity: { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["striking"] } },
  ],
  progression: "Doble progresión: al llegar al tope del rango en todas las series, sube la carga.",
  notes: "Calienta 10 minutos antes de cada sesión.",
};

const exercise = (name: string, muscleGroup: Exercise["muscleGroup"], extra: Partial<Exercise> = {}): Exercise => ({ name, aliases: [], muscleGroup, secondaryGroups: [], patterns: [], ...extra });
/** The catalog entries of ROUTINE's exercises. */
export const EXERCISES = new Map(
  [
    exercise("Press banca", "chest", { secondaryGroups: ["triceps", "shoulders"], equipment: "barbell" }),
    exercise("Press militar", "shoulders", { secondaryGroups: ["triceps"], equipment: "barbell" }),
    exercise("Sentadilla", "quads", { secondaryGroups: ["glutes"], equipment: "barbell" }),
  ].map((e) => [e.name, e]),
);

export const routineStoredPlan = (content: Partial<StoredRoutinePlan> = {}, plan: Partial<StoredPlan> = {}): StoredPlan => ({
  id: 20,
  type: "training",
  version: 2,
  status: "active",
  content: {
    plan: ROUTINE,
    phase: "Recomposición",
    generic: false,
    weeklySets: { chest: 4, shoulders: 3, quads: 5 },
    lowVolume: [],
    durationWeeks: 8,
    startedOn: null,
    ...content,
  } satisfies StoredRoutinePlan,
  reason: "Rutina nueva",
  createdAt: "2026-01-14T09:00:00.000Z",
  activatedAt: "2026-01-15T11:59:00.000Z",
  retiredAt: null,
  ...plan,
});

/** The fixture's foods as the author's list, in order: own:1 raw rice … own:4 oil, like FOODS. */
export const FOODS_SEED = [
  { name: "Arroz blanco", aliases: [], per100g: rawRice.per100g, pricePerKg: 1.5, shopSection: "Despensa" },
  { name: "Arroz cocido", aliases: [], per100g: cookedRice.per100g, cookedFrom: { food: "Arroz blanco", yield: 2.5 } },
  { name: "Pechuga de pollo", aliases: [], per100g: chicken.per100g, pricePerKg: 7, shopSection: "Carnicería" },
  { name: "Aceite de oliva", aliases: [], per100g: oil.per100g, shopSection: "Despensa" },
];

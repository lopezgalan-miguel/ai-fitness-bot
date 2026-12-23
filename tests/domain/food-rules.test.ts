import { describe, expect, it } from "vitest";
import { DAYS, evaluatePlan, type DietPlan } from "../../src/domain/diet.ts";
import { fitPlan } from "../../src/domain/diet-fit.ts";
import type { FoodGroup } from "../../src/domain/food-groups.ts";
import { checkFoodRules, excludedGroups, FOOD_RULES, looksLikeProteinPowder, unclassified } from "../../src/domain/food-rules.ts";
import type { Food } from "../../src/domain/foods.ts";

const food = (id: number, name: string, foodGroup: FoodGroup | null, macros: [number, number, number, number], over: Partial<Food> = {}): Food => ({
  ref: `own:${id}`,
  source: "own",
  name,
  sourceName: null,
  aliases: [],
  per100g: { kcal: macros[0], proteinG: macros[1], carbsG: macros[2], fatG: macros[3] },
  pricePerKg: 1,
  exchangeGroup: null,
  foodGroup,
  foodFamily: null,
  shopSection: null,
  rawFood: null,
  openPricesCategory: null,
  origin: "seed",
  barcode: null,
  quantityG: null,
  unitWeightG: null,
  sourceUrl: null,
  ...over,
});

const CATALOGUE = [
  food(1, "Pechuga de pollo", "poultry", [120, 22.5, 0, 2.6]),
  food(2, "Ternera", "red_meat", [125, 22, 0, 3.5]),
  food(3, "Merluza", "white_fish", [90, 18, 0, 1.3]),
  food(4, "Sardinas", "oily_fish", [208, 24.6, 0, 11.5]),
  food(5, "Huevo", "eggs", [143, 12.6, 0.7, 9.5]),
  food(6, "Lentejas", "legumes", [352, 24.6, 63, 1]),
  food(7, "Pasta blanca", "refined_grains", [371, 13, 75, 1.5], { foodFamily: "pasta" }),
  food(8, "Pasta integral", "whole_grains", [352, 14, 73, 2.9], { foodFamily: "pasta" }),
  food(9, "Arroz integral", "whole_grains", [367, 7.5, 76, 3.2], { foodFamily: "arroz" }),
  food(10, "Patata", "tubers", [77, 2, 17.5, 0.1]),
  food(11, "Pan integral", "whole_grains", [252, 12.4, 42.7, 3.5]),
  food(12, "Aceite de oliva", "olive_oil", [884, 0, 0, 100]),
  food(13, "Yogur", "dairy", [61, 3.5, 4.7, 3.3]),
  food(14, "Nueces", "nuts", [654, 15, 14, 65]),
  food(15, "Suero en polvo", "protein_powder", [380, 78, 8, 5]),
  food(16, "Garbanzos", "legumes", [378, 20, 63, 6]),
  ...["Zanahoria", "Calabacín", "Tomate", "Brócoli", "Cebolla", "Espinacas"].map((name, i) => food(20 + i, name, "vegetables", [30, 1.5, 6, 0.2])),
  ...["Manzana", "Plátano", "Naranja"].map((name, i) => food(30 + i, name, "fruit", [60, 0.7, 15, 0.2])),
  food(40, "Lentejas cocidas", "legumes", [116, 9, 20, 0.4], { rawFood: { name: "Lentejas", cookedYield: 2.5 } }),
];
const foods = new Map<string, Food>(CATALOGUE.map((f) => [f.ref, f]));
const item = (id: number, grams: number) => ({ food: `own:${id}`, grams });

/** A week that keeps every frequency; each test breaks one thing. */
function goodWeek(): DietPlan {
  const mains: [number, number][] = [[6, 1], [3, 10], [16, 4], [1, 9], [3, 8], [6, 2], [5, 9]];
  const dinners = [1, 5, 11, 3, 16, 5, 1];
  const main = (id: number) => item(id, id === 6 || id === 16 ? 80 : 120);
  return {
    days: DAYS.map((day, i) => {
      const [first, second] = mains[i] as [number, number];
      const dinner = dinners[i] as number;
      return {
        day,
        meals: [
          { name: "Desayuno", items: [item(11, 80), item(13, 200), item(30 + (i % 3), 150)] },
          { name: "Comida", items: [main(first), item(second === 1 || second === 4 ? 10 : second, 100), item(20 + (i % 6), 250), item(12, 10)] },
          { name: "Cena", items: [main(i === 2 ? 4 : dinner), item(20 + ((i + 1) % 6), 220), item(12, 10)] },
          { name: "Merienda", items: [item(30 + ((i + 1) % 3), 150), item(14, 20)] },
        ],
      };
    }),
  };
}
const check = (plan: DietPlan, over: { excluded?: Set<FoodGroup>; allowProteinPowder?: boolean } = {}) =>
  checkFoodRules({ plan, foods, rules: FOOD_RULES, excluded: over.excluded ?? new Set(), allowProteinPowder: over.allowProteinPowder ?? false });

describe("weekly frequencies", () => {
  it("accepts a varied week", () => {
    expect(check(goodWeek())).toEqual([]);
  });

  it("rejects the diet that started this: pasta five days, chicken four, three shakes, one fruit and hardly any vegetables", () => {
    const plan: DietPlan = {
      days: DAYS.map((day, i) => ({
        day,
        meals: [
          { name: "Desayuno", items: [item(15, 30), item(30, 150)] },
          { name: "Comida", items: [item(i < 5 ? 7 : 9, 100), item(i < 4 ? 1 : 2, 150), item(12, 10), ...(i < 2 ? [item(21, 200)] : [])] },
          { name: "Merienda", items: [item(15, 30)] },
          { name: "Cena", items: [item(15, 30)] },
        ],
      })),
    };
    const problems = check(plan).join("\n");
    expect(problems).toContain("Verduras (3 raciones de 150 g): mínimo 450 g al día; lunes 200 g, martes 200 g, miércoles 0 g");
    expect(problems).toContain("Fruta (2 raciones de 120 g): mínimo 240 g al día; lunes 150 g");
    expect(problems).toContain("Ave y conejo: máximo 3 comidas; en la semana 4 comidas");
    expect(problems).toContain("Carne roja y procesada: máximo 2 comidas; en la semana 3 comidas");
    expect(problems).toContain("Pescado y marisco: mínimo 3 comidas de 60 g o más; en la semana 0 comidas");
    expect(problems).toContain("Legumbres: mínimo 4 comidas de 40 g o más; en la semana 0 comidas");
    expect(problems).toContain("Proteína en polvo (el perfil no la pide: usa comida): máximo 0 comidas; en la semana 21 comidas");
    expect(problems).toContain("Variedad: pasta aparece 5 días; máximo 3");
    // 5 × 75 g of refined carbs against 2 × 76 g of whole ones: 375 / 527 = 71 %.
    expect(problems).toContain("Calidad de los hidratos: el 71 %");
  });

  it("counts white and wholemeal pasta as the same food for the variety, and lets bread be daily", () => {
    const plan = goodWeek();
    plan.days.slice(0, 4).forEach((day, i) => day.meals[3]!.items.push(item(i < 2 ? 7 : 8, 40)));
    // Four days here and the Saturday the week already had.
    expect(check(plan)).toEqual([expect.stringMatching(/pasta aparece 5 días/)]);
  });

  it("allows one shake a day, and no more, when the profile asks for it", () => {
    const plan = goodWeek();
    plan.days[0]!.meals[0]!.items.push(item(15, 30));
    expect(check(plan)).toEqual([expect.stringMatching(/Proteína en polvo/)]);
    expect(check(plan, { allowProteinPowder: true })).toEqual([]);
    plan.days[0]!.meals[1]!.items.push(item(15, 30));
    expect(check(plan, { allowProteinPowder: true })).toEqual([expect.stringMatching(/máximo 1 comidas al día; lunes 2/)]);
  });

  it("limits the amount of dairy, not only how often", () => {
    const plan = goodWeek();
    plan.days[0]!.meals[0]!.items[1]!.grams = 270;
    plan.days[0]!.meals[1]!.items.push(item(13, 270));
    plan.days[0]!.meals[3]!.items.push(item(13, 270));
    expect(check(plan)).toEqual([expect.stringMatching(/Cantidad de lácteos.*máximo 750 g al día; lunes 810 g/)]);
  });

  it("rejects oversized portions, weighed raw", () => {
    const plan = goodWeek();
    plan.days[0]!.meals[1]!.items[1]!.grams = 480;
    plan.days[1]!.meals[1]!.items[0]!.grams = 280;
    expect(check(plan)).toEqual([
      expect.stringContaining("Raciones demasiado grandes, en crudo: lunes Patata 480 g (máximo 350), martes Merluza 280 g (máximo 250)"),
    ]);
  });

  it("limits how many days the same legume appears", () => {
    const plan: DietPlan = { days: DAYS.map((day, i) => ({ day, meals: [{ name: "Comida", items: [item(i < 3 ? 6 : 40, i < 3 ? 60 : 150)] }] })) };
    expect(check(plan).join()).toContain("Variedad: Lentejas aparece 7 días; máximo 3");
  });

  it("allows eggs daily only to someone who eats neither meat nor fish", () => {
    const plan: DietPlan = { days: DAYS.map((day) => ({ day, meals: [{ name: "Cena", items: [item(5, 100)] }] })) };
    expect(check(plan).join()).toContain("Huevos y claras: máximo 4");
    expect(check(plan, { excluded: excludedGroups([], ["vegetariana"], CATALOGUE) }).join()).not.toContain("Huevos");
  });

  it("limits how much bread a day carries, however it is split", () => {
    const plan = goodWeek();
    plan.days[0]!.meals.push({ name: "Extra", items: [item(11, 120)] }, { name: "Otra", items: [item(11, 120)] });
    expect(check(plan).join()).toContain("Demasiado de un mismo alimento en el día: lunes Pan integral");
  });

  it("accepts potato in one meal a day only", () => {
    const plan: DietPlan = { days: [{ day: "mon", meals: ["Comida", "Cena"].map((name) => ({ name, items: [item(10, 200)] })) }] };
    expect(check(plan).join()).toContain("Patata o boniato en el mismo día: máximo 1 comidas al día; lunes 2");
  });

  it("weighs a cooked food as its raw food", () => {
    const week = (grams: number): DietPlan => ({ days: DAYS.map((day) => ({ day, meals: [{ name: "Comida", items: [item(40, grams)] }] })) });
    // 100 g cooked / 2.5 = 40 g dry, the serving that counts; 90 g are 36 g and do not.
    expect(check(week(100)).join()).not.toContain("Legumbres");
    expect(check(week(90)).join()).toContain("Legumbres: mínimo 4 comidas de 40 g o más; en la semana 0");
  });
});

describe("what the user does not eat", () => {
  it("demands no fish of someone who excludes it, by group or food by food", () => {
    expect([...excludedGroups(["pescado"], [], CATALOGUE)].sort()).toEqual(["oily_fish", "white_fish"]);
    expect([...excludedGroups(["pescado azul"], [], CATALOGUE)]).toEqual(["oily_fish"]);
    expect([...excludedGroups(["Sardinas"], [], CATALOGUE)]).toEqual(["oily_fish"]);
    expect([...excludedGroups([], ["vegetariana"], CATALOGUE)].sort()).toEqual(["oily_fish", "poultry", "processed_meat", "red_meat", "seafood", "white_fish"]);
    expect([...excludedGroups(["carne roja"], [], CATALOGUE)]).toEqual(["red_meat"]);
    expect([...excludedGroups(["lactosa"], [], CATALOGUE)]).toEqual(["dairy"]);
    expect(excludedGroups(["cerdo"], ["legumbres"], CATALOGUE).size).toBe(0);
  });

  it("still demands a group the catalogue lacks", () => {
    expect(excludedGroups([], [], CATALOGUE.slice(0, 2)).size).toBe(0);
  });
});

describe("classification", () => {
  it("finds the foods without a group", () => {
    expect(unclassified([food(1, "Sin grupo", null, [1, 0, 0, 0]), ...CATALOGUE]).map((f) => f.name)).toEqual(["Sin grupo"]);
  });

  it("knows protein powder by its name or its protein", () => {
    const like = (name: string, proteinG: number, sourceName: string | null = null) => looksLikeProteinPowder({ name, sourceName, per100g: { proteinG } });
    expect(like("Batido de proteínas", 20)).toBe(true);
    expect(like("Bebida en polvo", 50, "Beverages, Protein powder whey based")).toBe(true);
    expect(like("Aislado", 80)).toBe(true);
    expect(like("Yogur natural", 3.5)).toBe(false);
  });
});

describe("fitPlan", () => {
  const targets = { targetKcal: 1690, proteinG: 100, carbsG: 210, fatG: 50 };
  const tolerances = { kcalTolerancePct: 5, macroTolerancePct: 10 };
  const day = (grams: { bread: number; rice: number; chicken: number; oil: number }): DietPlan => ({
    days: DAYS.map((name) => ({
      day: name,
      meals: [
        { name: "Todo", items: [item(11, grams.bread), item(9, grams.rice), item(1, grams.chicken), item(12, grams.oil), item(14, 20), item(20, 450), item(30, 300)] },
      ],
    })),
  });

  it("moves the portions to reach the targets and leaves vegetables and fruit alone", () => {
    const proposed = day({ bread: 100, rice: 90, chicken: 300, oil: 20 });
    expect(evaluatePlan(proposed, foods, targets, tolerances).withinTolerance).toBe(false);
    const { plan, adjusted } = fitPlan(proposed, foods, targets, tolerances);
    expect(adjusted).toBe(true);
    expect(evaluatePlan(plan, foods, targets, tolerances).withinTolerance).toBe(true);
    const items = plan.days[0]!.meals[0]!.items;
    expect(items.map((i) => i.food)).toEqual(proposed.days[0]!.meals[0]!.items.map((i) => i.food));
    expect(items.slice(5)).toEqual([item(20, 450), item(30, 300)]);
  });

  it("never stretches a portion beyond its limits: a menu too far off stays off", () => {
    const { plan } = fitPlan(day({ bread: 20, rice: 20, chicken: 50, oil: 5 }), foods, targets, tolerances);
    expect(plan.days[0]!.meals[0]!.items[2]!.grams).toBe(80);
    expect(evaluatePlan(plan, foods, targets, tolerances).withinTolerance).toBe(false);
  });

  it("never raises a portion above what is normally eaten", () => {
    const { plan } = fitPlan(day({ bread: 100, rice: 90, chicken: 200, oil: 20 }), foods, { ...targets, proteinG: 200 }, tolerances);
    expect(plan.days[0]!.meals[0]!.items[2]!.grams).toBe(220);
  });

  it("moves a menu no further than it needs to enter the tolerance", () => {
    // Only the fat is out, by the oil: the chicken stays.
    const { plan } = fitPlan(day({ bread: 110, rice: 90, chicken: 280, oil: 32 }), foods, targets, tolerances);
    const evaluation = evaluatePlan(plan, foods, targets, tolerances);
    expect(evaluation.withinTolerance).toBe(true);
    expect(plan.days[0]!.meals[0]!.items[2]!.grams).toBeGreaterThanOrEqual(270);
  });

  it("does not touch a plan already within tolerance", () => {
    const { plan } = fitPlan(day({ bread: 100, rice: 90, chicken: 300, oil: 20 }), foods, targets, tolerances);
    expect(fitPlan(plan, foods, targets, tolerances)).toEqual({ plan, adjusted: false });
  });
});

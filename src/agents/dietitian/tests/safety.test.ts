import { describe, expect, it } from "vitest";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { dietRangeProblem, retireOutOfRangeDiets } from "../safety.ts";
import type { StoredDietPlan } from "../tools/index.ts";

const base: StoredDietPlan = {
  plan: { days: [] },
  targets: { targetKcal: 1730, proteinG: 122, carbsG: 202, fatG: 48 },
  phase: "Definición",
  energy: "deficit",
  tdee: 2162,
  settings: { energyPct: 20, proteinGPerKg: 2, fatPctOfCalories: 25 },
};

describe("dietRangeProblem", () => {
  it("finds nothing wrong with a diet inside every range", () => {
    expect(dietRangeProblem(base, TEST_CRITERIA)).toBeNull();
  });

  it("names the value that is now outside its range", () => {
    const criteria = {
      ...TEST_CRITERIA,
      nutrition: { ...TEST_CRITERIA.nutrition, calorieDeficitPct: { min: 5, default: 10, max: 15 } },
    };
    expect(dietRangeProblem(base, criteria)).toBe("Déficit calórico: 20 % está fuera del rango saludable (5–15 %).");
  });

  it("retires a deficit deeper than the maximum in kcal, measured against the TDEE it was made with", () => {
    const deep = { ...base, tdee: 2500, targets: { ...base.targets, targetKcal: 1900 } };
    expect(dietRangeProblem(deep, TEST_CRITERIA)).toMatch(/Déficit de 600 kcal al día: supera el máximo saludable de 500 kcal/);
    expect(dietRangeProblem({ ...deep, targets: { ...deep.targets, targetKcal: 2000 } }, TEST_CRITERIA)).toBeNull();
  });

  it("retires a deficit diet under the adult minimum for the user's sex", () => {
    const low = { ...base, tdee: 1500, targets: { ...base.targets, targetKcal: 1150 } };
    expect(dietRangeProblem(low, TEST_CRITERIA, "F")).toMatch(/Objetivo de 1150 kcal al día: por debajo del mínimo para adultos de 1200 kcal/);
    expect(dietRangeProblem({ ...low, targets: { ...low.targets, targetKcal: 1250 } }, TEST_CRITERIA, "F")).toBeNull();
    // Without the sex, the higher minimum applies.
    expect(dietRangeProblem({ ...low, targets: { ...low.targets, targetKcal: 1250 } }, TEST_CRITERIA)).toMatch(/1500 kcal/);
  });

  it("does not trust a deficit diet without the TDEE it was made with", () => {
    const { tdee: _t, ...noTdee } = { ...base, tdee: 2162 };
    expect(dietRangeProblem(noTdee, TEST_CRITERIA)).toMatch(/no se puede comprobar/);
  });

  it("does not trust a diet made before the ranges existed, which cannot be checked", () => {
    const { settings: _s, energy: _e, ...old } = base;
    expect(dietRangeProblem(old, TEST_CRITERIA)).toMatch(/no se puede comprobar/);
  });
});

describe("retireOutOfRangeDiets", () => {
  function setup() {
    const plans = new PlansRepo(openDatabase(":memory:"), 111111111);
    const lines: string[] = [];
    return { plans, lines, logger: createLogger("info", (line) => lines.push(line)) };
  }

  it("retires the active diet and any pending draft out of range, and says why", () => {
    const { plans, lines, logger } = setup();
    const unsafe = { ...base, settings: { ...base.settings!, proteinGPerKg: 3 } };
    const active = plans.saveDraft("diet", unsafe, "Activa");
    plans.activate(active.id);
    plans.saveDraft("diet", unsafe, "Borrador");
    const notices = retireOutOfRangeDiets(plans, TEST_CRITERIA, logger);
    expect(plans.getActive("diet")).toBeNull();
    expect(plans.listDrafts("diet")).toEqual([]);
    expect(notices).toEqual([
      "Dieta activa (versión 1) retirada: Proteína: 3 g/kg está fuera del rango saludable (1.6–2.4 g/kg).",
      "Borrador de dieta (versión 2) retirado: Proteína: 3 g/kg está fuera del rango saludable (1.6–2.4 g/kg).",
    ]);
    expect(lines.filter((l) => JSON.parse(l).msg === "diet_retired_out_of_range")).toHaveLength(2);
  });

  it("leaves a diet inside every range alone", () => {
    const { plans, logger } = setup();
    plans.activate(plans.saveDraft("diet", base, "Activa").id);
    expect(retireOutOfRangeDiets(plans, TEST_CRITERIA, logger)).toEqual([]);
    expect(plans.getActive("diet")).not.toBeNull();
  });
});

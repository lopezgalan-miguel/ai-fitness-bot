import { describe, expect, it } from "vitest";
import { buildShoppingList } from "../../src/domain/diet.ts";
import { createPriceResolver } from "../../src/foods/prices.ts";
import { planFoods } from "../../src/foods/shopping.ts";
import { createLogger } from "../../src/logger.ts";
import { DEFAULT_PDF_THEME } from "../../src/pdf/config.ts";
import { createPdfService, type PdfServiceDeps } from "../../src/pdf/service.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { DocumentsRepo } from "../../src/storage/repos/documents-repo.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../src/storage/repos/injuries-repo.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { PricesRepo } from "../../src/storage/repos/prices-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { BodyProgressSource } from "../../src/progress/body-source.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { compact, pdfText } from "../helpers/pdf-text.ts";
import { dietStoredPlan, EXERCISES, FOODS_SEED, GENERATED_AT, routineStoredPlan } from "./fixtures.ts";

const USER_ID = 111111111;

function setup(extra: Partial<PdfServiceDeps> = {}) {
  const db = openDatabase(":memory:");
  const lines: string[] = [];
  const foods = new FoodsRepo(db, USER_ID);
  foods.upsertSeed(FOODS_SEED);
  const deps: PdfServiceDeps = {
    plans: new PlansRepo(db, USER_ID),
    foods,
    prices: createPriceResolver({ prices: new PricesRepo(db, USER_ID), saved: null, source: null }),
    profiles: new ProfileRepo(db, USER_ID),
    exercises: new ExercisesRepo(db, USER_ID),
    injuries: new InjuriesRepo(db, USER_ID),
    documents: new DocumentsRepo(db, USER_ID),
    measurements: new MeasurementsRepo(db, USER_ID),
    progress: new BodyProgressSource(new MeasurementsRepo(db, USER_ID)),
    meals: new MealsRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    marks: new DayMarksRepo(db, USER_ID),
    settings: new SettingsRepo(db, USER_ID),
    criteria: TEST_CRITERIA,
    theme: DEFAULT_PDF_THEME,
    timezone: "Europe/Madrid",
    now: () => GENERATED_AT,
    logger: createLogger("debug", (line) => lines.push(line)),
    ...extra,
  };
  deps.profiles.save({ weeklyFoodBudgetEur: 60 });
  const activate = (stored: ReturnType<typeof dietStoredPlan>) => {
    const { id } = deps.plans.saveDraft(stored.type, stored.content, stored.reason, new Date("2026-01-14T09:00:00Z"));
    deps.plans.activate(id, new Date("2026-01-15T11:59:00Z"));
    return id;
  };
  return { deps, service: createPdfService(deps), activate, lines };
}

describe("createPdfService", () => {
  it("renders the PDF of a stored diet and records it in documents, without the file", async () => {
    const { deps, service, activate } = setup();
    const id = activate(dietStoredPlan());
    const file = await service.forPlan(id, "activation");
    expect(file).toMatchObject({ name: "dieta-v1.pdf", type: "diet", planId: id, version: 1 });
    expect(Buffer.from(file.content.subarray(0, 5)).toString("latin1")).toBe("%PDF-");
    expect(deps.documents.list()).toEqual([
      { id: expect.any(Number), type: "diet", planId: id, planVersion: 1, fileName: "dieta-v1.pdf", trigger: "activation", createdAt: GENERATED_AT.toISOString() },
    ]);
  });

  it("the shopping list in the diet's PDF is the one buildShoppingList makes for the stored plan", async () => {
    const { deps, service, activate } = setup();
    const id = activate(dietStoredPlan());
    const text = compact(pdfText((await service.forPlan(id, "command")).content));
    const { plan } = (deps.plans.get(id)!.content as ReturnType<typeof dietStoredPlan>["content"] & { plan: Parameters<typeof planFoods>[1] });
    const sections = buildShoppingList(plan, planFoods(deps.foods, plan), (name) => deps.foods.findOwn(name, 1)[0] ?? null);
    expect(sections.flatMap((s) => s.items).length).toBe(3);
    for (const item of sections.flatMap((s) => [s.section, ...s.items.map((i) => `${i.name}${i.grams} g`)])) {
      expect(text).toContain(compact(item));
    }
    // Chicken 2100 g × 7 €/kg + raw rice 700 g × 1,5 €/kg; the oil has no price.
    expect(text).toContain(compact("Coste aproximado de la semana: 15,75 € (presupuesto: 60 €)."));
    expect(text).toContain(compact("Sin precio, fuera del coste: Aceite de oliva."));
  });

  it("without the price data the diet still has its shopping section, saying why it is missing", async () => {
    const failingPrices = { priceOf: async () => Promise.reject(new Error("sin red")) };
    const { service, activate, lines } = setup({ prices: failingPrices as unknown as PdfServiceDeps["prices"] });
    const id = activate(dietStoredPlan());
    const text = compact(pdfText((await service.forPlan(id, "command")).content));
    expect(text).toContain(compact("Lista de la compra"));
    expect(text).toContain(compact("No he podido calcular la lista de la compra"));
    expect(lines.map((l) => JSON.parse(l).msg)).toContain("pdf_shopping_failed");
  });

  it("renders a routine and recommends a professional while there are active injuries", async () => {
    const { deps, service, activate } = setup();
    const id = activate(routineStoredPlan());
    deps.injuries.record({ zone: "hombro", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: [], avoidMuscleGroups: [] } });
    const file = await service.forPlan(id, "activation");
    expect(file).toMatchObject({ name: "rutina-v1.pdf", type: "training" });
    expect(compact(pdfText(file.content))).toContain(compact("consulta a un profesional sanitario"));
    expect(deps.documents.list()[0]).toMatchObject({ type: "training", trigger: "activation" });
  });

  it("names the muscles of the routine's exercises from the catalog, also when the routine uses an alias", async () => {
    const { deps, service, activate } = setup();
    const [bench, ...rest] = [...EXERCISES.values()];
    deps.exercises.upsertSeed([{ ...bench!, name: "Press de banca con barra", aliases: ["Press banca"] }, ...rest]);
    const text = compact(pdfText((await service.forPlan(activate(routineStoredPlan()), "command")).content));
    expect(text).toContain(compact("Pecho y hombros"));
  });

  it("lists the active plans, the diet first", () => {
    const { service, activate } = setup();
    expect(service.activePlans()).toEqual([]);
    const routine = activate(routineStoredPlan());
    const diet = activate(dietStoredPlan());
    expect(service.activePlans().map((p) => p.id)).toEqual([diet, routine]);
  });

  it("fails without recording anything when the plan does not exist or the render fails", async () => {
    const { deps, service, activate } = setup({ render: async () => Promise.reject(new Error("boom")) });
    await expect(service.forPlan(99, "command")).rejects.toThrow();
    const id = activate(dietStoredPlan());
    await expect(service.forPlan(id, "command")).rejects.toThrow("boom");
    expect(deps.documents.list()).toEqual([]);
  });
});

import type { StoredDietPlan } from "../agents/dietitian/tools/index.ts";
import type { StoredRoutinePlan } from "../agents/trainer/tools/index.ts";
import { currentBody } from "../domain/body.ts";
import { localIsoDate } from "../domain/dates.ts";
import type { Criteria } from "../domain/criteria.ts";
import type { PriceResolver } from "../foods/prices.ts";
import { planFoods, planShopping, type PlanShopping } from "../foods/shopping.ts";
import type { Logger } from "../logger.ts";
import type { DocumentsRepo, DocumentTrigger } from "../storage/repos/documents-repo.ts";
import type { FoodsRepo } from "../storage/repos/foods-repo.ts";
import type { ExercisesRepo } from "../storage/repos/exercises-repo.ts";
import type { InjuriesRepo } from "../storage/repos/injuries-repo.ts";
import type { PlansRepo, PlanType, StoredPlan } from "../storage/repos/plans-repo.ts";
import type { ProfileRepo } from "../storage/repos/profile-repo.ts";
import type { MeasurementsRepo } from "../storage/repos/measurements-repo.ts";
import type { ProgressSource } from "../progress/progress-source.ts";
import type { DateRange } from "../domain/checkin.ts";
import { periodData, periodText, type PeriodDeps } from "../reports/period.ts";
import { fullHistory } from "../progress/evolution.ts";
import type { PdfTheme } from "./config.ts";
import { buildBodyDocument } from "./templates/body.ts";
import { buildMealsReport, buildTrainingReport } from "./templates/period.ts";
import { buildDocument, renderDocument, type PdfData } from "./render.ts";

export type PdfServiceDeps = PeriodDeps & {
  plans: PlansRepo;
  foods: FoodsRepo;
  prices: PriceResolver;
  profiles: ProfileRepo;
  injuries: InjuriesRepo;
  /** The catalog: which muscles each exercise of a routine works, for its drawing. */
  exercises: ExercisesRepo;
  documents: DocumentsRepo;
  measurements: MeasurementsRepo;
  progress: ProgressSource;
  /** For the default duration of an older routine; null while config/criteria.json is missing. */
  criteria: Criteria | null;
  theme: PdfTheme;
  timezone: string;
  now?: () => Date;
  logger: Logger;
  /** Lays out the document; replaceable in tests. */
  render?: typeof renderDocument;
};

/** A PDF ready to send: its file name and bytes, and the plan it comes from. */
export type PdfFile = { name: string; content: Uint8Array; type: PlanType; planId: number; version: number };

export type PeriodReports = { text: string; documents: { name: string; content: Uint8Array }[] };

export type PdfService = {
  /** The PDF of a stored plan, rendered by code (no model) and recorded in `documents`. Throws if it cannot. */
  forPlan(planId: number, trigger: DocumentTrigger): Promise<PdfFile>;
  /** The body report of today, by code, with the last measurements or, with `fullHistory`, all of them. null if the profile lacks the sex, the birth date, the height or the weight. */
  bodyReport(options?: { fullHistory: boolean }): Promise<{ name: string; content: Uint8Array } | null>;
  /** The meals and the training of some days, by code: the PDFs of what there is to tell, and the text that goes with them. */
  periodReports(range: DateRange): Promise<PeriodReports>;
  /** The active diet and routine, those that exist, the diet first. */
  activePlans(): StoredPlan[];
};

/** The common PDF service: it reads the plan and what its template needs, renders it and records it. */
export function createPdfService(deps: PdfServiceDeps): PdfService {
  const now = deps.now ?? (() => new Date());
  const render = deps.render ?? renderDocument;

  async function dietShopping(stored: StoredPlan, foods: ReturnType<typeof planFoods>): Promise<PlanShopping | null> {
    if (foods.size === 0) return null;
    try {
      return await planShopping(deps, (stored.content as StoredDietPlan).plan, foods);
    } catch (error) {
      // The diet's PDF still goes out: its shopping section says the list could not be computed.
      deps.logger.warn("pdf_shopping_failed", { planId: stored.id, detail: (error as Error).message });
      return null;
    }
  }

  async function dataFor(stored: StoredPlan, generatedAt: Date): Promise<PdfData[PlanType]> {
    const { timezone } = deps;
    if (stored.type === "diet") {
      const foods = planFoods(deps.foods, (stored.content as StoredDietPlan).plan);
      return {
        plan: stored,
        foods,
        shopping: await dietShopping(stored, foods),
        budgetEur: deps.profiles.get()?.weeklyFoodBudgetEur ?? null,
        generatedAt,
        timezone,
      };
    }
    const names = (stored.content as StoredRoutinePlan).plan.days.flatMap((day) => day.exercises.map((e) => e.exercise));
    return {
      plan: stored,
      exercises: new Map(
        [...new Set(names)].flatMap((name) => {
          const exercise = deps.exercises.byKey(name);
          return exercise === null ? [] : [[name, exercise] as const];
        }),
      ),
      activeInjuries: deps.injuries.listActive().length > 0,
      defaultDurationWeeks: deps.criteria?.training?.routineDurationWeeks.default ?? null,
      generatedAt,
      timezone,
    };
  }

  return {
    async forPlan(planId, trigger) {
      const stored = deps.plans.get(planId);
      if (stored === null) throw new Error(`Plan ${planId} not found`);
      const generatedAt = now();
      const data = await dataFor(stored, generatedAt);
      const model = buildDocument(stored.type, data);
      const content = await render(model, deps.theme);
      const name = model.fileName;
      deps.documents.record({ type: stored.type, planId: stored.id, planVersion: stored.version, fileName: name, trigger }, generatedAt);
      deps.logger.info("pdf_generated", { type: stored.type, version: stored.version, trigger, bytes: content.byteLength });
      return { name, content, type: stored.type, planId: stored.id, version: stored.version };
    },
    async bodyReport(options) {
      const generatedAt = now();
      const { timezone } = deps;
      const current = currentBody(deps.profiles.get(), deps.measurements.list(), localIsoDate(generatedAt, timezone));
      if (current === null) return null;
      const history = await fullHistory(deps.progress, generatedAt);
      const model = buildBodyDocument({ current, history, generatedAt, timezone, fullHistory: options?.fullHistory ?? false });
      const content = await render(model, deps.theme);
      deps.logger.info("pdf_generated", { type: "body", bytes: content.byteLength });
      return { name: model.fileName, content };
    },
    async periodReports(range) {
      const generatedAt = now();
      const data = periodData(deps, range, generatedAt);
      const context = { range, generatedAt, timezone: deps.timezone };
      const models = [
        ...(data.meals === null ? [] : [buildMealsReport(data.meals, context)]),
        ...(data.training === null ? [] : [buildTrainingReport(data.training, data.energy, context)]),
      ];
      const documents: PeriodReports["documents"] = [];
      for (const model of models) documents.push({ name: model.fileName, content: await render(model, deps.theme) });
      deps.logger.info("pdf_generated", { type: "period", documents: documents.length });
      return { text: periodText(data), documents };
    },
    activePlans() {
      return (["diet", "training"] as const).map((type) => deps.plans.getActive(type)).filter((p): p is StoredPlan => p !== null);
    },
  };
}

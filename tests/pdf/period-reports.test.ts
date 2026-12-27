import { describe, expect, it } from "vitest";
import { BODY_PAUSE_SETTING } from "../../src/progress/record.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";
import { compact, pdfText } from "../helpers/pdf-text.ts";
import { pdfService } from "../helpers/team.ts";

const RANGE = { from: "2026-01-01", to: "2026-01-15" };
const at = (iso: string) => new Date(iso);

/** A fictitious month: two diets, one routine day (Monday) and karate. */
function setup() {
  const db = openDatabase(":memory:");
  const plans = new PlansRepo(db, 1);
  const diet = (kcal: number) => ({ plan: { days: [] }, phase: "Fase", targets: { targetKcal: kcal, proteinG: 120, carbsG: 220, fatG: 60 } });
  plans.activate(plans.saveDraft("diet", diet(2000), "r", at("2026-01-02T08:00:00Z")).id, at("2026-01-02T08:00:00Z"));
  plans.activate(plans.saveDraft("diet", diet(1800), "r", at("2026-01-10T08:00:00Z")).id, at("2026-01-10T08:00:00Z"));
  const routine = { plan: { progression: "p", days: [{ name: "Torso", weekday: "mon", exercises: [] }] }, phase: "Fase" };
  plans.activate(plans.saveDraft("training", routine, "r", at("2026-01-02T08:00:00Z")).id, at("2026-01-02T08:00:00Z"));
  const meals = new MealsRepo(db, 1);
  const eat = (iso: string, kcal: number) =>
    meals.confirm(
      meals.savePending({ type: "lunch", description: "Arroz", eatenAt: at(iso), items: [], totals: { kcal, proteinG: 90, carbsG: 200, fatG: 50 }, origin: "text", confidence: "high" }).id,
    );
  eat("2026-01-03T13:00:00Z", 2300);
  eat("2026-01-12T13:00:00Z", 1800);
  const workouts = new WorkoutsRepo(db, 1);
  workouts.logActivity({ date: "2026-01-06", type: "Kárate", durationMin: 60, intensity: "moderate" });
  new ProfileRepo(db, 1).save({ weightKg: 70 });
  new MeasurementsRepo(db, 1).save("2026-01-05", { weightKg: 60 });
  new DayMarksRepo(db, 1).set("2026-01-12", "no_training");
  return { db, plans, service: pdfService(db, 1, { now: () => at("2026-01-15T12:00:00Z") }) };
}

describe("period reports", () => {
  it("compare each day with the diet active that day, and planned sessions with what was done", async () => {
    const { service } = setup();
    const reports = await service.periodReports(RANGE);
    expect(reports.documents.map((d) => d.name)).toEqual(["informe-comidas-2026-01-01-2026-01-15.pdf", "informe-entrenos-2026-01-01-2026-01-15.pdf"]);
    const [meals, training] = reports.documents.map((d) => compact(pdfText(d.content))) as [string, string];
    // The 3rd: 2300 − 2000 = +300, 15 %. The 12th, with the second diet: 1800, no deviation.
    for (const phrase of ["Informe de comidas", "2300 kcal", "+300 kcal", "+15 %", "1800 kcal", "Sin apuntar"]) expect(meals, phrase).toContain(compact(phrase));
    // 10.3 × 60 kg (that week's weight, not the profile's) × 1 h = 618.
    for (const phrase of ["Informe de entrenos", "Kárate", "618 kcal", "No entrenaste", "Compendium"]) expect(training, phrase).toContain(compact(phrase));
    expect(reports.text).toContain("del 1 al 15 de enero de 2026");
    expect(reports.text).toContain("+150 kcal");
  });

  it("carry no calories while the body report is paused for health", async () => {
    const { db, service } = setup();
    new SettingsRepo(db, 1).set(BODY_PAUSE_SETTING, "1");
    const reports = await service.periodReports(RANGE);
    expect(reports.documents.map((d) => d.name)).toEqual(["informe-entrenos-2026-01-01-2026-01-15.pdf"]);
    expect(pdfText(reports.documents[0]!.content)).not.toContain("kcal");
    expect(reports.text).not.toContain("kcal");
  });

  it("stop comparing with a diet from the day it was retired", async () => {
    const { plans, service } = setup();
    plans.retire(plans.getActive("diet")!.id, at("2026-01-11T08:00:00Z"));
    const reports = await service.periodReports(RANGE);
    // Only the 3rd is compared: 300 on average.
    expect(reports.text).toContain("+300 kcal");
  });

  it("without anything logged there is nothing to send", async () => {
    const reports = await pdfService(openDatabase(":memory:"), 1, { now: () => at("2026-01-15T12:00:00Z") }).periodReports(RANGE);
    expect(reports.documents).toEqual([]);
    expect(reports.text).toMatch(/nada apuntado/);
  });
});

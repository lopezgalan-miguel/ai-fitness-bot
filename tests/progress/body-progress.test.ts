import { describe, expect, it } from "vitest";
import { exportData } from "../../src/export.ts";
import { BodyProgressSource } from "../../src/progress/body-source.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { CheckinsRepo } from "../../src/storage/repos/checkins-repo.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";

const week = { from: "2026-01-01", to: "2026-01-07", strengthSessions: 0, activities: 0, plannedSessions: null, meals: null, target: null };
const setup = () => {
  const db = openDatabase(":memory:");
  const checkins = new CheckinsRepo(db, 1);
  const measurements = new MeasurementsRepo(db, 1);
  const weigh = (date: string, weightKg: number) => checkins.recordAnswers(checkins.open(date, week), { weightKg }, null);
  return { db, measurements, weigh, progress: new BodyProgressSource(checkins, measurements) };
};

describe("MeasurementsRepo", () => {
  it("keeps one row a day: a second one completes and corrects it", () => {
    const { measurements } = setup();
    measurements.save("2026-01-10", { waistCm: 90, weightKg: 80 });
    measurements.save("2026-01-10", { waistCm: 89, hipCm: 100 });
    expect(measurements.list()).toEqual([{ date: "2026-01-10", weightKg: 80, waistCm: 89, hipCm: 100 }]);
  });

  it("keeps each user's apart and goes with /exportar", () => {
    const { db, measurements } = setup();
    measurements.save("2026-01-10", { waistCm: 90 });
    expect(new MeasurementsRepo(db, 2).list()).toEqual([]);
    expect(JSON.parse(exportData(db, 1, new Date())).tables.body_measurements).toHaveLength(1);
  });
});

describe("BodyProgressSource", () => {
  it("joins the check-ins' weights and the measurements by date; the measurement wins", async () => {
    const { measurements, weigh, progress } = setup();
    weigh("2026-01-11", 80);
    weigh("2026-01-18", 79);
    measurements.save("2026-01-18", { weightKg: 78.6, waistCm: 88, hipCm: 100 });
    measurements.save("2026-01-05", { waistCm: 91, bodyFatPct: 22 });
    expect(await progress.getHistory(new Date(0), new Date("2026-02-01T00:00:00Z"))).toEqual([
      { date: "2026-01-05", bodyFatPct: 22, perimetersCm: { waist: 91 } },
      { date: "2026-01-11", weightKg: 80 },
      { date: "2026-01-18", weightKg: 78.6, perimetersCm: { waist: 88, hip: 100 }, waistHipRatio: 0.88 },
    ]);
    expect((await progress.getLatest())?.date).toBe("2026-01-18");
  });
});

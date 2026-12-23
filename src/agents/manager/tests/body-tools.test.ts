import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { BodyProgressSource } from "../../../progress/body-source.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MeasurementsRepo } from "../../../storage/repos/measurements-repo.ts";
import { SettingsRepo } from "../../../storage/repos/settings-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { pauseBodyReport, saveBodyMeasurements, sendBodyReport, type BodyToolDeps } from "../tools/body.ts";

let deps: BodyToolDeps;
let lines: string[];
beforeEach(() => {
  const db = openDatabase(":memory:");
  lines = [];
  const measurements = new MeasurementsRepo(db, 1);
  deps = {
    profiles: new ProfileRepo(db, 1), measurements, progress: new BodyProgressSource(measurements), settings: new SettingsRepo(db, 1),
    timezone: "Europe/Madrid", turnStartedAt: new Date("2026-01-15T23:30:00Z"), logger: createLogger("info", (line) => lines.push(line)),
  };
  deps.profiles.save({ sex: "M", birthDate: "1990-06-15", heightCm: 178, weightKg: 80, activityLevel: "moderate" });
});

describe("save_body_measurements", () => {
  it("stores them on the local day, updates the profile and gives the metrics and the evolution by code", async () => {
    deps.measurements.save("2025-12-20", { weightKg: 81, waistCm: 92 });
    const result = await saveBodyMeasurements(deps, { weightKg: 79, waistCm: 90, hipCm: 100, bodyFatPct: 21 });
    expect(result).toMatchObject({ ok: true, date: "2026-01-16", report: true, metrics: { fat: { pct: 21, measured: true } } });
    expect((result as { evolution: string[] }).evolution).toContain("- Cintura: 90 cm el 2026-01-16 (-2 cm desde el 2025-12-20).");
    expect(deps.profiles.get()).toMatchObject({ weightKg: 79, bodyFatPct: 21, heightCm: 178 });
    expect(lines.map((line) => Object.keys(JSON.parse(line)).sort())).toEqual([["level", "msg", "ok", "time", "tool"]]);
  });

  it("yesterday's weight is the latest one, and correcting it corrects the profile", async () => {
    await saveBodyMeasurements(deps, { date: "2026-01-15", weightKg: 97 });
    expect(deps.profiles.get()?.weightKg).toBe(97);
    await saveBodyMeasurements(deps, { date: "2026-01-15", weightKg: 79 });
    expect(deps.profiles.get()?.weightKg).toBe(79);
  });

  it("a weight from before the latest one does not touch the profile", async () => {
    await saveBodyMeasurements(deps, { weightKg: 78 });
    await saveBodyMeasurements(deps, { date: "2026-01-15", weightKg: 81 });
    expect(deps.profiles.get()?.weightKg).toBe(78);
  });

  it("while paused, neither measurements nor report", async () => {
    pauseBodyReport(deps, { paused: true });
    expect(await saveBodyMeasurements(deps, { waistCm: 90 })).toMatchObject({ ok: false });
    expect(sendBodyReport(deps)).toMatchObject({ ok: false });
    expect(deps.measurements.list()).toEqual([]);
    pauseBodyReport(deps, { paused: false });
    expect(sendBodyReport(deps)).toMatchObject({ ok: true });
  });

  it("an earlier day goes to the evolution but not to the profile", async () => {
    expect(await saveBodyMeasurements(deps, { date: "2025-12-02", weightKg: 82 })).toMatchObject({ ok: true, date: "2025-12-02" });
    expect(deps.profiles.get()?.weightKg).toBe(80);
  });

  it("rejects future dates, values out of reason and an empty call, without storing anything", async () => {
    for (const bad of [{ date: "2026-01-17", waistCm: 90 }, { waistCm: 0.9 }, { date: "2026-01-10" }, { date: "ayer", waistCm: 90 }]) {
      expect(await saveBodyMeasurements(deps, bad)).toMatchObject({ ok: false });
    }
    expect(deps.measurements.list()).toEqual([]);
  });

  it("stores them without a report while the profile lacks something", async () => {
    deps.profiles.save({ weightKg: 80 });
    expect(await saveBodyMeasurements(deps, { waistCm: 90 })).toMatchObject({ ok: true, report: false, missing: ["sex", "birthDate", "heightCm"] });
    expect(sendBodyReport(deps)).toMatchObject({ ok: false });
  });
});

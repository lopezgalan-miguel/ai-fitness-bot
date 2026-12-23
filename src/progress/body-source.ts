import type { MeasurementsRepo } from "../storage/repos/measurements-repo.ts";
import type { BodySnapshot, ProgressSource } from "./progress-source.ts";

/** What the user has weighed and measured, by date: the check-in, the profile and the measurements write there. */
export class BodyProgressSource implements ProgressSource {
  private readonly measurements: MeasurementsRepo;

  constructor(measurements: MeasurementsRepo) {
    this.measurements = measurements;
  }

  private all(): BodySnapshot[] {
    return this.measurements.list().map(({ date, weightKg, waistCm, hipCm, bodyFatPct }) => {
      const perimetersCm = { ...(waistCm === undefined ? {} : { waist: waistCm }), ...(hipCm === undefined ? {} : { hip: hipCm }) };
      return {
        date,
        ...(weightKg === undefined ? {} : { weightKg }),
        ...(bodyFatPct === undefined ? {} : { bodyFatPct }),
        ...(Object.keys(perimetersCm).length === 0 ? {} : { perimetersCm }),
        ...(waistCm === undefined || hipCm === undefined ? {} : { waistHipRatio: Math.round((waistCm / hipCm) * 100) / 100 }),
      };
    });
  }

  async getLatest(): Promise<BodySnapshot | null> {
    return this.all().at(-1) ?? null;
  }

  async getHistory(from: Date, to: Date): Promise<BodySnapshot[]> {
    const [first, last] = [from, to].map((date) => date.toISOString().slice(0, 10)) as [string, string];
    return this.all().filter(({ date }) => date >= first && date <= last);
  }
}

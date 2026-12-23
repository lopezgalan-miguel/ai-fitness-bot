import type { CheckinsRepo } from "../storage/repos/checkins-repo.ts";
import type { MeasurementsRepo } from "../storage/repos/measurements-repo.ts";
import type { BodySnapshot, ProgressSource } from "./progress-source.ts";

/** The weights of the check-ins and the user's measurements, by date. On the same day the measurement wins. */
export class BodyProgressSource implements ProgressSource {
  private readonly checkins: CheckinsRepo;
  private readonly measurements: MeasurementsRepo;

  constructor(checkins: CheckinsRepo, measurements: MeasurementsRepo) {
    this.checkins = checkins;
    this.measurements = measurements;
  }

  private all(): BodySnapshot[] {
    const byDate = new Map<string, BodySnapshot>();
    for (const { date, answers } of this.checkins.answered()) {
      if (answers?.weightKg !== undefined) byDate.set(date, { date, weightKg: answers.weightKg });
    }
    for (const { date, weightKg, waistCm, hipCm, bodyFatPct } of this.measurements.list()) {
      const perimetersCm = { ...(waistCm === undefined ? {} : { waist: waistCm }), ...(hipCm === undefined ? {} : { hip: hipCm }) };
      byDate.set(date, {
        ...(byDate.get(date) ?? { date }),
        ...(weightKg === undefined ? {} : { weightKg }),
        ...(bodyFatPct === undefined ? {} : { bodyFatPct }),
        ...(Object.keys(perimetersCm).length === 0 ? {} : { perimetersCm }),
        ...(waistCm === undefined || hipCm === undefined ? {} : { waistHipRatio: Math.round((waistCm / hipCm) * 100) / 100 }),
      });
    }
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }

  async getLatest(): Promise<BodySnapshot | null> {
    return this.all().at(-1) ?? null;
  }

  async getHistory(from: Date, to: Date): Promise<BodySnapshot[]> {
    const [first, last] = [from, to].map((date) => date.toISOString().slice(0, 10)) as [string, string];
    return this.all().filter(({ date }) => date >= first && date <= last);
  }
}

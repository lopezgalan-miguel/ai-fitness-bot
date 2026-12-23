import type { CheckinsRepo } from "../storage/repos/checkins-repo.ts";
import type { BodySnapshot, ProgressSource } from "./progress-source.ts";

/** The weights the user gives in each check-in. */
export class ProfileProgressSource implements ProgressSource {
  private readonly checkins: CheckinsRepo;

  constructor(checkins: CheckinsRepo) {
    this.checkins = checkins;
  }

  private all(): BodySnapshot[] {
    return this.checkins.answered().flatMap(({ date, answers }) => (answers?.weightKg === undefined ? [] : [{ date, weightKg: answers.weightKg }]));
  }

  async getLatest(): Promise<BodySnapshot | null> {
    return this.all().at(-1) ?? null;
  }

  async getHistory(from: Date, to: Date): Promise<BodySnapshot[]> {
    const [first, last] = [from, to].map((date) => date.toISOString().slice(0, 10)) as [string, string];
    return this.all().filter(({ date }) => date >= first && date <= last);
  }
}

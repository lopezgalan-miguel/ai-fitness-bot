/** Body data of one day, aligned with the metrics of Corparex. v1 only has the weight. */
export type BodySnapshot = {
  /** Local calendar date, AAAA-MM-DD. */
  date: string;
  weightKg?: number;
  bodyFatPct?: number;
  leanMassKg?: number;
  bmi?: number;
  waistHipRatio?: number;
  perimetersCm?: Record<string, number>;
};

/** Where body data come from: the check-ins in v1, Corparex later, without touching the agent. */
export interface ProgressSource {
  getLatest(): Promise<BodySnapshot | null>;
  getHistory(from: Date, to: Date): Promise<BodySnapshot[]>;
}

/** Body data of one day, aligned with the metrics of Corparex. The bot fills the weight, the measured fat and the waist and hip. */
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

/** Where body data come from: the check-ins and the measurements the user gives. */
export interface ProgressSource {
  getLatest(): Promise<BodySnapshot | null>;
  getHistory(from: Date, to: Date): Promise<BodySnapshot[]>;
}

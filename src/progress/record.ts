import { MEASURE_DAYS, type Measures } from "../domain/body.ts";
import { mergeProfile } from "../domain/profile.ts";
import { shiftDate } from "../domain/schedule.ts";
import type { MeasurementsRepo } from "../storage/repos/measurements-repo.ts";
import type { ProfileRepo } from "../storage/repos/profile-repo.ts";

/** Set by the manager when measuring the body can do harm: pregnancy, signs of an eating disorder. */
export const BODY_PAUSE_SETTING = "body_report_paused";

/**
 * The one way in for a weight or a fat with its date. The profile keeps the latest: a day before the latest
 * one does not touch it, and neither does an old day when the profile has a value nobody dated.
 */
export function recordBody(
  deps: { profiles: ProfileRepo; measurements: MeasurementsRepo },
  date: string,
  measures: Measures,
  { today, now }: { today: string; now: Date },
): void {
  const before = deps.measurements.list();
  const profile = deps.profiles.get();
  deps.measurements.save(date, measures, now);
  const patch: { weightKg?: number; bodyFatPct?: number } = {};
  for (const key of ["weightKg", "bodyFatPct"] as const) {
    const value = measures[key];
    if (value === undefined) continue;
    const latest = before.findLast((m) => m[key] !== undefined);
    if (latest !== undefined && latest.date > date) continue;
    const correcting = latest?.date === date && profile?.[key] === latest[key];
    if (profile?.[key] === undefined || correcting || date >= shiftDate(today, -MEASURE_DAYS)) patch[key] = value;
  }
  if (Object.keys(patch).length > 0) deps.profiles.save(mergeProfile(profile, patch));
}

/** The weight and the fat of a change to the profile, as given today. */
export function dateProfileChange(
  deps: { profiles: ProfileRepo; measurements: MeasurementsRepo },
  { weightKg, bodyFatPct }: { weightKg?: number | undefined; bodyFatPct?: number | undefined },
  when: { today: string; now: Date },
): void {
  if (weightKg === undefined && bodyFatPct === undefined) return;
  recordBody(deps, when.today, { ...(weightKg === undefined ? {} : { weightKg }), ...(bodyFatPct === undefined ? {} : { bodyFatPct }) }, when);
}

import { describe, expect, it } from "vitest";
import { bestOneRepMax, estimateOneRepMax, loadForPct, loadForReps, maxRepsAt } from "../../src/domain/loads.ts";
import { sessionMinutes } from "../../src/domain/training-methods.ts";
import { exerciseSchema, type Exercise } from "../../src/domain/training.ts";

const make = (value: Partial<Exercise>) => exerciseSchema.parse({ name: "X", muscleGroup: "chest", equipment: "barbell", ...value });
const set = (reps: number, loadKg: number | null, rir: number | null = null) => ({ reps, loadKg, rir });

describe("the estimated maximum", () => {
  it("uses Epley, counts the reps in reserve and does not guess from long sets", () => {
    expect(estimateOneRepMax(set(1, 100))).toBe(100);
    expect(estimateOneRepMax(set(5, 100))).toBeCloseTo(116.7, 1);
    expect(estimateOneRepMax(set(3, 100, 2))).toBeCloseTo(116.7, 1);
    expect(estimateOneRepMax(set(15, 60))).toBeNull();
    expect(estimateOneRepMax(set(8, null))).toBeNull();
  });
  it("takes the best recent set, and only of an exercise whose load is all of it", () => {
    const sets = [set(5, 100), set(8, 80), set(20, 60)];
    expect(bestOneRepMax(make({}), sets)).toBeCloseTo(116.7, 1);
    expect(bestOneRepMax(make({}), [])).toBeNull();
    for (const other of [{ equipment: "bodyweight" as const }, { needs: ["pull_up_bar" as const] }, { measure: "seconds" as const }, { explosive: true }]) {
      expect(bestOneRepMax(make(other), sets)).toBeNull();
    }
  });
});

describe("the load", () => {
  it("is rounded down to a load that exists", () => {
    expect(loadForPct(116.7, 80, 2.5)).toBe(92.5);
    expect(loadForPct(50, 70, 2)).toBe(34);
    expect(loadForReps(116.7, 5, 2, 2.5)).toBe(92.5);
  });
  it("knows how many reps come out at a percentage", () => {
    expect(maxRepsAt(80)).toBe(7);
    expect(maxRepsAt(90)).toBe(3);
  });
});

describe("how long a session takes", () => {
  const entry = { sets: 3, repMin: 10, repMax: 10, restSec: 80 };
  it("adds the work, the rests and the warm-up", () => {
    // 3 × (40 s + 80 s) and five minutes to warm up.
    expect(sessionMinutes([entry])).toBe(11);
    expect(sessionMinutes([])).toBe(0);
  });
  it("rests once per round in a superset, and follows the tempo and the seconds", () => {
    expect(sessionMinutes([{ ...entry, superset: "A" }, { ...entry, superset: "A" }])).toBe(13);
    expect(sessionMinutes([{ ...entry, tempo: "4-1-3" }])).toBe(13);
    expect(sessionMinutes([{ sets: 3, repMin: 40, repMax: 40, unit: "seconds", restSec: 80 }])).toBe(11);
    expect(sessionMinutes([{ ...entry, method: "emom", sets: 10 }])).toBe(15);
  });
});

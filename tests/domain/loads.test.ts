import { describe, expect, it } from "vitest";
import { bestOneRepMax, estimateOneRepMax, loadForPct, loadForReps, maxRepsAt } from "../../src/domain/loads.ts";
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

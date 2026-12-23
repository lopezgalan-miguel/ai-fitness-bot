import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkVolume,
  compareWithPrevious,
  exerciseConflicts,
  exerciseKey,
  exerciseSchema,
  inferActivityDay,
  inferWorkoutDay,
  INTENSITIES,
  INTENSITY_LABELS,
  isLowerBody,
  loadExercisesSeed,
  MOVEMENT_PATTERN_LABELS,
  MOVEMENT_PATTERNS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  routineConflicts,
  activityConflicts,
  routinePlanSchema,
  sessionForToday,
  suggestNext,
  topSet,
  volumeLoadKg,
  weeklySets,
  type Exercise,
  type RoutinePlan,
} from "../../src/domain/training.ts";

// Fictitious catalog for the tests.
const bench: Exercise = exerciseSchema.parse({
  name: "Press banca",
  aliases: ["press de banca", "bench press"],
  muscleGroup: "chest",
  secondaryGroups: ["triceps", "shoulders"],
  patterns: ["horizontal_push"],
});
const squat: Exercise = exerciseSchema.parse({ name: "Sentadilla", muscleGroup: "quads", secondaryGroups: ["glutes"], patterns: ["squat", "axial_load"] });
const row: Exercise = exerciseSchema.parse({ name: "Remo con barra", muscleGroup: "back", secondaryGroups: ["biceps"], patterns: ["horizontal_pull", "hip_hinge"] });
const CATALOG = [bench, squat, row];
const catalog = (name: string) => CATALOG.find((ex) => [ex.name, ...ex.aliases].map(exerciseKey).includes(exerciseKey(name))) ?? null;

const entry = (exercise: string, sets: number, repMin = 8, repMax = 12) => ({ exercise, sets, repMin, repMax });

function plan(days: unknown[], sessionsPerWeek?: number): RoutinePlan {
  return routinePlanSchema.parse({ days, progression: "Doble progresión", ...(sessionsPerWeek === undefined ? {} : { sessionsPerWeek }) });
}

describe("labels", () => {
  it("names every muscle group, movement pattern and intensity in Spanish", () => {
    expect(Object.keys(MUSCLE_GROUP_LABELS).sort()).toEqual([...MUSCLE_GROUPS].sort());
    expect(Object.keys(MOVEMENT_PATTERN_LABELS).sort()).toEqual([...MOVEMENT_PATTERNS].sort());
    expect(Object.keys(INTENSITY_LABELS).sort()).toEqual([...INTENSITIES].sort());
    expect(MUSCLE_GROUP_LABELS.hamstrings).toBe("isquiotibiales");
    expect(INTENSITY_LABELS.moderate).toBe("moderada");
  });

  it("counts glutes, quads, hamstrings, calves and adductors as lower body", () => {
    expect(MUSCLE_GROUPS.filter(isLowerBody)).toEqual(["glutes", "quads", "hamstrings", "calves", "adductors"]);
  });
});

describe("exerciseSchema", () => {
  it("fills empty lists and rejects unknown groups, patterns or fields", () => {
    expect(exerciseSchema.parse({ name: " Dominadas ", muscleGroup: "back" })).toEqual({
      name: "Dominadas",
      aliases: [],
      muscleGroup: "back",
      secondaryGroups: [],
      patterns: [],
    });
    expect(exerciseSchema.safeParse({ name: "X", muscleGroup: "elbow" }).success).toBe(false);
    expect(exerciseSchema.safeParse({ name: "X", muscleGroup: "back", patterns: ["dance"] }).success).toBe(false);
    expect(exerciseSchema.safeParse({ name: "X", muscleGroup: "back", extra: 1 }).success).toBe(false);
  });

  it("keys names like foods: no accents, no case, single spaces", () => {
    expect(exerciseKey("  Press  de BANCA inclinado ")).toBe("press de banca inclinado");
    expect(exerciseKey("Zancadas búlgaras")).toBe("zancadas bulgaras");
  });
});

describe("routinePlanSchema", () => {
  it("accepts strength days, activity days and both", () => {
    const parsed = plan([
      { name: "Torso", weekday: "mon", exercises: [{ ...entry("Press banca", 4), rir: 2 }] },
      { name: "Artes marciales", weekday: "wed", activity: { type: "Kickboxing", durationMin: 60, intensity: "high" } },
    ]);
    expect(parsed.days[1]?.exercises).toEqual([]);
  });

  it("accepts the patterns of an activity, from the closed list", () => {
    const parsed = plan([{ name: "Boxeo", weekday: "mon", activity: { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["striking", "impact"] } }]);
    expect(parsed.days[0]?.activity?.patterns).toEqual(["striking", "impact"]);
    const unknown = { name: "Boxeo", weekday: "mon", activity: { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["punching"] } };
    expect(routinePlanSchema.safeParse({ progression: "x", days: [unknown] }).success).toBe(false);
  });

  it("requires the sessions per week when any day has no weekday, and not when every day has one", () => {
    const rotationDays = [
      { name: "A", exercises: [entry("Press banca", 3)] },
      { name: "B", weekday: "thu", exercises: [entry("Sentadilla", 3)] },
    ];
    const missing = routinePlanSchema.safeParse({ progression: "x", days: rotationDays });
    expect(missing.success).toBe(false);
    expect(missing.error?.issues[0]?.path).toEqual(["sessionsPerWeek"]);
    expect(routinePlanSchema.safeParse({ progression: "x", days: rotationDays, sessionsPerWeek: 4 }).success).toBe(true);
    for (const bad of [0, 15, 2.5]) {
      expect(routinePlanSchema.safeParse({ progression: "x", days: rotationDays, sessionsPerWeek: bad }).success).toBe(false);
    }
    const byWeekday = [{ name: "A", weekday: "mon", exercises: [entry("Press banca", 3)] }];
    expect(routinePlanSchema.safeParse({ progression: "x", days: byWeekday }).success).toBe(true);
  });

  it("rejects a day with neither exercises nor activity", () => {
    expect(routinePlanSchema.safeParse({ days: [{ name: "Vacío" }], progression: "x" }).success).toBe(false);
  });

  it("rejects an inverted rep range, a repeated weekday and a repeated day name", () => {
    const base = { progression: "x" };
    expect(routinePlanSchema.safeParse({ ...base, days: [{ name: "A", exercises: [entry("Press banca", 3, 12, 8)] }] }).success).toBe(false);
    const sameWeekday = [
      { name: "A", weekday: "mon", exercises: [entry("Press banca", 3)] },
      { name: "B", weekday: "mon", exercises: [entry("Sentadilla", 3)] },
    ];
    expect(routinePlanSchema.safeParse({ ...base, days: sameWeekday }).success).toBe(false);
    const sameName = [
      { name: "Pierna", exercises: [entry("Sentadilla", 3)] },
      { name: "pierna", exercises: [entry("Sentadilla", 3)] },
    ];
    expect(routinePlanSchema.safeParse({ ...base, sessionsPerWeek: 2, days: sameName }).success).toBe(false);
  });

  it("rejects more than seven days, no days and unknown fields", () => {
    const day = (i: number) => ({ name: `D${i}`, exercises: [entry("Press banca", 3)] });
    expect(routinePlanSchema.safeParse({ progression: "x", days: [] }).success).toBe(false);
    expect(routinePlanSchema.safeParse({ progression: "x", sessionsPerWeek: 3, days: [1, 2, 3, 4, 5, 6, 7, 8].map(day) }).success).toBe(false);
    expect(routinePlanSchema.safeParse({ progression: "x", sessionsPerWeek: 3, days: [day(1)], extra: true }).success).toBe(false);
  });
});

describe("weeklySets and checkVolume", () => {
  const routine = plan([
    { name: "A", weekday: "mon", exercises: [entry("Press banca", 4), entry("Sentadilla", 3), entry("Curl araña", 3)] },
    { name: "B", weekday: "wed", exercises: [entry("press de banca", 4), entry("Remo con barra", 3)] },
    { name: "C", weekday: "fri", activity: { type: "Judo", durationMin: 90, intensity: "moderate" } },
  ]);

  it("counts only the main group of each exercise and lists the unknown ones", () => {
    expect(weeklySets(routine, catalog)).toEqual({ sets: { chest: 8, quads: 3, back: 3 }, unknown: ["Curl araña"] });
  });

  it("in rotation, scales each day's sets by sessions per week over the days of the routine", () => {
    const ab = (sessionsPerWeek: number) =>
      plan(
        [
          { name: "A", exercises: [entry("Press banca", 6), entry("press de banca", 6)] },
          { name: "B", exercises: [entry("Sentadilla", 6), entry("Sentadilla", 6)] },
        ],
        sessionsPerWeek,
      );
    // A/B four times a week: each day comes twice, so its 12 sets count 24.
    expect(weeklySets(ab(4), catalog).sets).toEqual({ chest: 24, quads: 24 });
    expect(checkVolume(weeklySets(ab(4), catalog).sets, { min: 6, default: 12, max: 20 }).tooHigh).toEqual([
      { group: "chest", sets: 24 },
      { group: "quads", sets: 24 },
    ]);
    // Three days in rotation, twice a week: 12 × 2/3 = 8; 4 × 2/3 = 2.666… → 2.7.
    const abc = plan(
      [
        { name: "A", exercises: [entry("Press banca", 6), entry("Press banca", 6)] },
        { name: "B", exercises: [entry("Sentadilla", 4)] },
        { name: "C", activity: { type: "Judo", durationMin: 60, intensity: "high" } },
      ],
      2,
    );
    expect(weeklySets(abc, catalog).sets).toEqual({ chest: 8, quads: 2.7 });
  });

  it("rejects groups above the maximum and notes those below the minimum, but not those not trained", () => {
    expect(checkVolume({ chest: 22, quads: 3, back: 6, biceps: 0 }, { min: 6, default: 12, max: 20 })).toEqual({
      tooHigh: [{ group: "chest", sets: 22 }],
      low: [{ group: "quads", sets: 3 }],
    });
    expect(checkVolume({ chest: 20 }, { min: 6, default: 12, max: 20 })).toEqual({ tooHigh: [], low: [] });
  });
});

describe("conflicts with injuries", () => {
  const shoulder = { id: 7, zone: "Hombro derecho", restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: ["shoulders" as const] } };
  const back = { id: 9, zone: "Zona lumbar", restrictions: { avoidPatterns: ["axial_load" as const, "hip_hinge" as const], avoidMuscleGroups: [] } };

  it("explains each matching pattern and group, main or secondary", () => {
    expect(exerciseConflicts(bench, [shoulder, back])).toEqual([
      { injuryId: 7, zone: "Hombro derecho", reasons: ["trabaja hombros como grupo secundario"] },
    ]);
    expect(exerciseConflicts(squat, [shoulder, back])).toEqual([
      { injuryId: 9, zone: "Zona lumbar", reasons: ["implica carga axial sobre la columna"] },
    ]);
    const press = exerciseSchema.parse({ name: "Press militar", muscleGroup: "shoulders", patterns: ["overhead", "axial_load"] });
    expect(exerciseConflicts(press, [shoulder])).toEqual([
      {
        injuryId: 7,
        zone: "Hombro derecho",
        reasons: ["implica brazos por encima de la cabeza", "trabaja hombros como grupo principal"],
      },
    ]);
  });

  it("finds every exercise of a routine that clashes, by day, and skips the unknown ones", () => {
    const routine = plan(
      [
        { name: "Torso", exercises: [entry("Press banca", 4), entry("Remo con barra", 3), entry("Desconocido", 3)] },
        { name: "Pierna", exercises: [entry("Sentadilla", 4)] },
      ],
      2,
    );
    expect(routineConflicts(routine, catalog, [back])).toEqual([
      { day: "Torso", exercise: "Remo con barra", injuryId: 9, zone: "Zona lumbar", reasons: ["implica bisagra de cadera"] },
      { day: "Pierna", exercise: "Sentadilla", injuryId: 9, zone: "Zona lumbar", reasons: ["implica carga axial sobre la columna"] },
    ]);
    expect(routineConflicts(routine, catalog, [])).toEqual([]);
  });

  it("also checks the activity of each day by its patterns", () => {
    const wrist = { id: 4, zone: "Muñeca derecha", restrictions: { avoidPatterns: ["striking" as const, "wrist_load" as const], avoidMuscleGroups: [] } };
    const routine = plan([
      { name: "Torso", weekday: "mon", exercises: [entry("Press banca", 4)] },
      { name: "Boxeo", weekday: "wed", activity: { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["striking", "impact", "wrist_load"] } },
      { name: "Carrera", weekday: "fri", activity: { type: "Carrera", durationMin: 30, intensity: "moderate" } },
    ]);
    expect(routineConflicts(routine, catalog, [wrist])).toEqual([
      { day: "Boxeo", exercise: "Boxeo", injuryId: 4, zone: "Muñeca derecha", reasons: ["implica golpeo", "implica carga sobre la muñeca en extensión"] },
    ]);
    expect(activityConflicts({ type: "Boxeo", patterns: ["striking"] }, [wrist])).toEqual([
      { injuryId: 4, zone: "Muñeca derecha", reasons: ["implica golpeo"] },
    ]);
    expect(activityConflicts({ type: "Carrera" }, [wrist])).toEqual([]);
  });
});

describe("inferring the routine day of a log", () => {
  const routine = plan(
    [
      { name: "Torso", exercises: [entry("Press banca", 4), entry("Remo con barra", 3)] },
      { name: "Pierna", exercises: [entry("Sentadilla", 4), entry("press de banca", 2)] },
      { name: "Artes marciales", activity: { type: "Judo", durationMin: 90, intensity: "high" } },
      { name: "Boxeo", activity: { type: "Boxeo", durationMin: 60, intensity: "high" } },
    ],
    4,
  );

  it("a workout belongs to the day with most exercises in common, by catalog key", () => {
    expect(inferWorkoutDay(routine, ["Press banca", "Remo con barra"], catalog)).toBe("Torso");
    // An alias in the routine («press de banca») is the same exercise as the one logged.
    expect(inferWorkoutDay(routine, ["bench press", "Sentadilla"], catalog)).toBe("Pierna");
    // A tie: no day.
    expect(inferWorkoutDay(routine, ["Press banca"], catalog)).toBeNull();
    expect(inferWorkoutDay(routine, ["Sentadilla"], catalog)).toBe("Pierna");
    expect(inferWorkoutDay(routine, ["Curl araña"], catalog)).toBeNull();
    expect(inferWorkoutDay(routine, [], catalog)).toBeNull();
  });

  it("an activity belongs to the day whose activity has the same type, ignoring accents and case", () => {
    expect(inferActivityDay(routine, "JUDO")).toBe("Artes marciales");
    expect(inferActivityDay(routine, "boxeo")).toBe("Boxeo");
    expect(inferActivityDay(routine, "Natación")).toBeNull();
  });
});

describe("sets: top set, volume and comparison", () => {
  const s = (reps: number, loadKg: number | null) => ({ reps, loadKg });

  it("takes the heaviest set, then the one with more reps", () => {
    expect(topSet([s(10, 70), s(8, 80), s(6, 80)])).toEqual(s(8, 80));
    expect(topSet([s(12, null), s(15, null)])).toEqual(s(15, null));
    expect(topSet([s(20, null), s(5, 10)])).toEqual(s(5, 10));
    expect(() => topSet([])).toThrow();
  });

  it("adds reps by load, counting bodyweight as zero, rounded to 0.1", () => {
    expect(volumeLoadKg([s(8, 80), s(8, 80), s(8, 80), s(8, 80)])).toBe(2560);
    expect(volumeLoadKg([s(3, 22.55)])).toBe(67.7);
    expect(volumeLoadKg([s(10, null)])).toBe(0);
  });

  it("is the first time without a previous session", () => {
    expect(compareWithPrevious([s(8, 80)], null)).toEqual({
      trend: "first",
      currentTop: s(8, 80),
      previousTop: null,
      currentVolumeKg: 640,
      previousVolumeKg: null,
    });
  });

  it("is better with more load on the top set, or the same load and more reps", () => {
    expect(compareWithPrevious([s(6, 82.5)], [s(8, 80)]).trend).toBe("better");
    expect(compareWithPrevious([s(9, 80), s(7, 80)], [s(8, 80), s(8, 80)]).trend).toBe("better");
    expect(compareWithPrevious([s(8, 80), s(8, 80)], [s(8, 80), s(7, 80)])).toEqual({
      trend: "better",
      currentTop: s(8, 80),
      previousTop: s(8, 80),
      currentVolumeKg: 1280,
      previousVolumeKg: 1200,
    });
  });

  it("is worse the other way round and the same when nothing changes", () => {
    expect(compareWithPrevious([s(8, 77.5)], [s(8, 80)]).trend).toBe("worse");
    expect(compareWithPrevious([s(8, 80)], [s(8, 80), s(8, 80)]).trend).toBe("worse");
    expect(compareWithPrevious([s(8, 80), s(8, 80)], [s(8, 80), s(8, 80)]).trend).toBe("same");
  });

  it("compares bodyweight sets by their reps", () => {
    expect(compareWithPrevious([s(10, null), s(10, null)], [s(10, null), s(8, null)]).trend).toBe("better");
    expect(compareWithPrevious([s(9, null)], [s(10, null)]).trend).toBe("worse");
  });
});

describe("suggestNext", () => {
  const increments = { upperBodyIncrementKg: 2.5, lowerBodyIncrementKg: 5 };
  const repRange = { min: 8, max: 12 };

  it("raises the load and goes back to the bottom of the range once every working set reaches the top", () => {
    const sets = [{ reps: 12, loadKg: 80 }, { reps: 12, loadKg: 80 }, { reps: 15, loadKg: 60 }];
    expect(suggestNext({ sets, repRange, lowerBody: false, increments })).toMatchObject({ loadKg: 82.5, targetReps: 8 });
    expect(suggestNext({ sets, repRange, lowerBody: true, increments })).toMatchObject({ loadKg: 85, targetReps: 8 });
  });

  it("keeps the load and asks for one more rep when a working set falls short", () => {
    const result = suggestNext({ sets: [{ reps: 12, loadKg: 80 }, { reps: 10, loadKg: 80 }], repRange, lowerBody: false, increments });
    expect(result).toMatchObject({ loadKg: 80, targetReps: 11 });
    expect(result.reason).toMatch(/80 kg/);
  });

  it("without load works on reps up to the top of the range, then asks for something harder", () => {
    expect(suggestNext({ sets: [{ reps: 12, loadKg: null }, { reps: 9, loadKg: null }], repRange, lowerBody: false, increments })).toMatchObject({
      loadKg: null,
      targetReps: 10,
    });
    expect(suggestNext({ sets: [{ reps: 14, loadKg: null }], repRange, lowerBody: false, increments })).toMatchObject({
      loadKg: null,
      targetReps: 12,
      reason: expect.stringMatching(/más difícil/),
    });
  });

  it("raises a dumbbell exercise by the dumbbell step, to a dumbbell that exists", () => {
    const sets = [{ reps: 12, loadKg: 24 }, { reps: 12, loadKg: 24 }];
    const withDumbbells = { ...increments, dumbbellIncrementKg: 2 };
    expect(suggestNext({ sets, repRange, lowerBody: false, dumbbell: true, increments: withDumbbells })).toMatchObject({ loadKg: 26 });
    expect(suggestNext({ sets, repRange, lowerBody: true, dumbbell: true, increments: withDumbbells })).toMatchObject({ loadKg: 26 });
    // A barbell exercise keeps its own step.
    expect(suggestNext({ sets, repRange, lowerBody: false, dumbbell: false, increments: withDumbbells })).toMatchObject({ loadKg: 25 });
  });

  it("without a dumbbell step, a dumbbell exercise takes its body part's step", () => {
    const sets = [{ reps: 12, loadKg: 24 }];
    expect(suggestNext({ sets, repRange, lowerBody: false, dumbbell: true, increments })).toMatchObject({ loadKg: 25 });
  });

  it("lands the new load on a multiple of the step, never on an odd value like 26.5", () => {
    const sets = [{ reps: 12, loadKg: 24 }];
    expect(suggestNext({ sets, repRange, lowerBody: false, increments })).toMatchObject({ loadKg: 25 });
    expect(suggestNext({ sets: [{ reps: 12, loadKg: 61 }], repRange, lowerBody: true, increments })).toMatchObject({ loadKg: 65 });
    expect(suggestNext({ sets: [{ reps: 12, loadKg: 26 }], repRange, lowerBody: false, dumbbell: true, increments: { ...increments, dumbbellIncrementKg: 2 } })).toMatchObject({ loadKg: 28 });
  });

  it("never asks for more than the top of the range while the load stays", () => {
    expect(suggestNext({ sets: [{ reps: 12, loadKg: 50 }, { reps: 11, loadKg: 50 }], repRange, lowerBody: false, increments })).toMatchObject({
      loadKg: 50,
      targetReps: 12,
    });
  });
});

describe("sessionForToday", () => {
  const byWeekday = plan([
    { name: "Torso", weekday: "mon", exercises: [entry("Press banca", 4)] },
    { name: "Pierna", weekday: "thu", exercises: [entry("Sentadilla", 4)] },
  ]);
  const rotation = plan(
    [
      { name: "A", exercises: [entry("Press banca", 4)] },
      { name: "B", exercises: [entry("Sentadilla", 4)] },
      { name: "C", activity: { type: "Boxeo", durationMin: 60, intensity: "high" } },
    ],
    3,
  );

  it("picks the day of the week when the routine has them, or rest", () => {
    expect(sessionForToday(byWeekday, "thu", "Torso")).toMatchObject({ day: { name: "Pierna" }, why: "weekday" });
    expect(sessionForToday(byWeekday, "tue", null)).toEqual({ day: null, why: "rest" });
  });

  it("otherwise follows the rotation after the last day logged, starting over at the end", () => {
    expect(sessionForToday(rotation, "tue", null)).toMatchObject({ day: { name: "A" }, why: "rotation" });
    expect(sessionForToday(rotation, "tue", "a")).toMatchObject({ day: { name: "B" }, why: "rotation" });
    expect(sessionForToday(rotation, "tue", "C")).toMatchObject({ day: { name: "A" }, why: "rotation" });
    expect(sessionForToday(rotation, "tue", "Otro")).toMatchObject({ day: { name: "A" }, why: "rotation" });
  });
});

describe("loadExercisesSeed", () => {
  function file(content: string): string {
    const path = join(mkdtempSync(join(tmpdir(), "exercises-")), "exercises.seed.json");
    writeFileSync(path, content);
    return path;
  }

  it("loads a valid list and reports a missing file", () => {
    const result = loadExercisesSeed(file(JSON.stringify({ exercises: [{ name: "Dominadas", muscleGroup: "back", patterns: ["vertical_pull", "grip"] }] })));
    expect(result).toEqual({
      ok: true,
      exercises: [{ name: "Dominadas", aliases: [], muscleGroup: "back", secondaryGroups: [], patterns: ["vertical_pull", "grip"] }],
    });
    expect(loadExercisesSeed("/nonexistent/exercises.json")).toMatchObject({ ok: false, reason: "missing" });
  });

  it("loads the shipped template, which is empty on purpose and lists the valid groups and patterns", () => {
    const path = new URL("../../config/exercises.seed.example.json", import.meta.url).pathname;
    expect(loadExercisesSeed(path)).toEqual({ ok: true, exercises: [] });
    const template = JSON.parse(readFileSync(path, "utf8")) as { _gruposMusculares: unknown; _patrones: unknown };
    expect(template._gruposMusculares).toEqual(MUSCLE_GROUP_LABELS);
    expect(template._patrones).toEqual(MOVEMENT_PATTERN_LABELS);
  });

  it("rejects invalid JSON, unknown values and a name or alias used twice", () => {
    expect(loadExercisesSeed(file("{"))).toMatchObject({ ok: false, reason: "invalid" });
    expect(loadExercisesSeed(file(JSON.stringify({ exercises: [{ name: "X", muscleGroup: "elbow" }] })))).toMatchObject({ ok: false, reason: "invalid" });
    const twice = { exercises: [{ name: "Press banca", muscleGroup: "chest" }, { name: "Press inclinado", aliases: ["press BANCA"], muscleGroup: "chest" }] };
    expect(loadExercisesSeed(file(JSON.stringify(twice)))).toMatchObject({ ok: false, reason: "invalid", detail: expect.stringMatching(/press BANCA/) });
  });
});

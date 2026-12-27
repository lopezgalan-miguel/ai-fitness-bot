import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { TEST_CRITERIA } from "../../../../tests/helpers/criteria.ts";
import {
  addExercise,
  correctWorkout,
  createTrainerTools,
  findExercise,
  getActiveRoutine,
  getExerciseProgress,
  getWorkoutHistory,
  logActivity,
  logWorkout,
  saveRoutine,
} from "../tools/index.ts";
import { routine, trainerFixture } from "./fixtures.ts";

const shoulder = {
  zone: "Hombro derecho",
  description: "Molestia al empujar",
  diagnosed: false,
  restrictions: { avoidPatterns: ["horizontal_push" as const], avoidMuscleGroups: [] },
};

function activeRoutine(deps: ReturnType<typeof trainerFixture>["deps"]) {
  const saved = saveRoutine(deps, { plan: routine(), reason: "Primera rutina" });
  if (!saved.ok) throw new Error(saved.error);
  deps.plans.activate(saved.planId);
}

describe("duration of a strength session", () => {
  it("is kept when the user says it, and a correction without it does not lose it", () => {
    const { deps } = trainerFixture();
    const entries = [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }];
    expect(logWorkout(deps, { entries, durationMin: 55 })).toMatchObject({ ok: true, sessionId: 1 });
    const duration = () => deps.workouts.sessions({ fromDate: "2026-01-01" })[0]?.durationMin;
    expect(duration()).toBe(55);
    expect(correctWorkout(deps, { sessionId: 1, entries: [{ ...entries[0], loadKg: 85 }] })).toMatchObject({ ok: true });
    expect(duration()).toBe(55);
    expect(correctWorkout(deps, { sessionId: 1, durationMin: 70 })).toMatchObject({ ok: true });
    expect(duration()).toBe(70);
  });
});

describe("log_workout", () => {
  it("«press banca 4x8 con 80» creates one session with 4 sets", () => {
    const { deps } = trainerFixture();
    const result = logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    expect(result).toMatchObject({ ok: true, sessionId: 1, date: "2026-01-15", exercises: [{ exercise: "Press banca", sets: 4 }] });
    const sessions = deps.workouts.sessions({ fromDate: "2026-01-01" });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.sets).toEqual([1, 2, 3, 4].map((setNumber) => ({ exercise: "Press banca", setNumber, reps: 8, loadKg: 80, rir: null })));
  });

  it("normalizes the exercise with the catalog: an alias logs the catalog name", () => {
    const { deps } = trainerFixture();
    expect(logWorkout(deps, { entries: [{ exercise: "PRESS DE BANCA", reps: 10, loadKg: 60 }] })).toMatchObject({
      ok: true,
      exercises: [{ exercise: "Press banca", sets: 1 }],
    });
  });

  it("compares with the previous session of the exercise and suggests the next load (default range 8–12)", () => {
    const { deps } = trainerFixture();
    logWorkout(deps, { date: "2026-01-12", entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 77.5 }] });
    const result = logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    // Before: 4 × 8 × 77.5 = 2480 kg. Now: 4 × 8 × 80 = 2560 kg. 8 reps < 12: same load, one more rep.
    expect(result).toMatchObject({
      ok: true,
      exercises: [
        {
          exercise: "Press banca",
          previousDate: "2026-01-12",
          comparison: {
            trend: "better",
            currentTop: { reps: 8, loadKg: 80 },
            previousTop: { reps: 8, loadKg: 77.5 },
            currentVolumeKg: 2560,
            previousVolumeKg: 2480,
          },
          repRange: { min: 8, max: 12, from: "default" },
          suggestion: { loadKg: 80, targetReps: 9 },
        },
      ],
    });
  });

  it("the first session of an exercise has nothing to compare with", () => {
    const { deps } = trainerFixture();
    expect(logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] })).toMatchObject({
      ok: true,
      exercises: [{ previousDate: null, comparison: { trend: "first", previousTop: null, currentVolumeKg: 2560 } }],
    });
  });

  it("uses the rep range of the active routine: every set at the top (6–8) raises the upper body load 2.5 kg", () => {
    const { deps } = trainerFixture();
    activeRoutine(deps);
    const result = logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    expect(result).toMatchObject({
      ok: true,
      exercises: [{ repRange: { min: 6, max: 8, from: "routine" }, suggestion: { loadKg: 82.5, targetReps: 6 } }],
    });
  });

  it("raises a lower body exercise 5 kg, and an alias in the routine still counts as the exercise", () => {
    const { deps } = trainerFixture();
    activeRoutine(deps);
    const result = logWorkout(deps, {
      entries: [
        { exercise: "Sentadilla", sets: 3, reps: 5, loadKg: 100 },
        { exercise: "Press inclinado con mancuernas", sets: 3, reps: 10, loadKg: 20 },
      ],
    });
    // Sentadilla: 3–5 in the routine, 5 reps in every set → 100 + 5. Press inclinado: 8–12, 10 → 11.
    expect(result).toMatchObject({
      ok: true,
      exercises: [
        { exercise: "Sentadilla", suggestion: { loadKg: 105, targetReps: 3 } },
        { exercise: "Press inclinado con mancuernas", repRange: { min: 8, max: 12, from: "routine" }, suggestion: { loadKg: 20, targetReps: 11 } },
      ],
    });
  });

  it("raises a dumbbell exercise by the dumbbell step of the criteria, to a dumbbell that exists", () => {
    const { deps } = trainerFixture();
    const training = TEST_CRITERIA.training!;
    const criteria = { ...TEST_CRITERIA, training: { ...training, progression: { ...training.progression, dumbbellIncrementKg: 2 } } };
    const result = logWorkout({ ...deps, criteria }, { entries: [{ exercise: "Press inclinado con mancuernas", sets: 3, reps: 12, loadKg: 24 }] });
    expect(result).toMatchObject({ ok: true, exercises: [{ suggestion: { loadKg: 26, targetReps: 8 } }] });
  });

  it("bodyweight sets: only the reps progress", () => {
    const { deps } = trainerFixture();
    expect(logWorkout(deps, { entries: [{ exercise: "Dominadas", sets: 3, reps: 7 }] })).toMatchObject({
      ok: true,
      exercises: [{ comparison: { currentTop: { reps: 7, loadKg: null }, currentVolumeKg: 0 }, suggestion: { loadKg: null, targetReps: 8 } }],
    });
  });

  it("puts every entry of the same exercise in one block, numbering its sets in order", () => {
    const { deps } = trainerFixture();
    const result = logWorkout(deps, {
      entries: [
        { exercise: "Press banca", sets: 1, reps: 10, loadKg: 60 },
        { exercise: "Sentadilla", sets: 2, reps: 5, loadKg: 90 },
        { exercise: "press de banca", sets: 2, reps: 8, loadKg: 80 },
      ],
    });
    expect(result).toMatchObject({ ok: true, exercises: [{ exercise: "Press banca", sets: 3 }, { exercise: "Sentadilla", sets: 2 }] });
    const sets = deps.workouts.sessions({ fromDate: "2026-01-01" })[0]?.sets.filter((s) => s.exercise === "Press banca");
    expect(sets?.map((s) => [s.setNumber, s.loadKg])).toEqual([[1, 60], [2, 80], [3, 80]]);
  });

  it("an unknown exercise returns candidates from the catalog and saves nothing", () => {
    const { deps } = trainerFixture();
    const result = logWorkout(deps, {
      entries: [
        { exercise: "Sentadilla", sets: 3, reps: 5, loadKg: 100 },
        { exercise: "press", sets: 3, reps: 10, loadKg: 40 },
      ],
    });
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(/press/),
      unknown: [{ exercise: "press", candidates: ["Press banca", "Press militar", "Press inclinado con mancuernas"] }],
    });
    expect(deps.workouts.sessions({ fromDate: "2000-01-01" })).toEqual([]);
  });

  it("the default date is today in the user's time zone, not in UTC", () => {
    const { deps } = trainerFixture({ now: new Date("2026-01-15T23:30:00Z") });
    expect(logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] })).toMatchObject({ ok: true, date: "2026-01-16" });
  });

  it("rejects a future date and an invalid one, and saves nothing", () => {
    const { deps } = trainerFixture({ now: new Date("2026-01-15T23:30:00Z") });
    expect(logWorkout(deps, { date: "2026-01-17", entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] })).toEqual({
      ok: false,
      error: expect.stringMatching(/futura/),
    });
    expect(logWorkout(deps, { date: "2026-02-30", entries: [{ exercise: "Press banca", reps: 8 }] })).toMatchObject({ ok: false });
    expect(deps.workouts.lastSession()).toBeNull();
    expect(logWorkout(deps, { date: "2026-01-16", entries: [{ exercise: "Press banca", reps: 8 }] })).toMatchObject({ ok: true });
  });

  it("rejects malformed entries", () => {
    const { deps } = trainerFixture();
    expect(logWorkout(deps, { entries: [] })).toMatchObject({ ok: false });
    expect(logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 0, reps: 8 }] })).toMatchObject({ ok: false });
    expect(logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: -5 }] })).toMatchObject({ ok: false });
  });

  it("logs it anyway when an exercise clashes with an active injury, with a warning", () => {
    const { deps } = trainerFixture();
    deps.injuries.record(shoulder, deps.now());
    const result = logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    expect(result).toMatchObject({ ok: true, warnings: [expect.stringMatching(/Press banca.*Hombro derecho.*empuje horizontal/)] });
  });

  it("without the professional criteria it logs and compares, but gives no suggestion", () => {
    const { deps } = trainerFixture();
    const result = logWorkout({ ...deps, criteria: null }, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    expect(result).toMatchObject({ ok: true, exercises: [{ comparison: { trend: "first" }, suggestion: null }] });
  });

  it("keeps the routine day as named in the active routine", () => {
    const { deps } = trainerFixture();
    activeRoutine(deps);
    logWorkout(deps, { routineDay: "torso", perceivedEffort: 8, entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] });
    expect(deps.workouts.lastSession()).toMatchObject({ routineDay: "Torso" });
  });

  it("without a routine day, infers it from the active routine: the day with most exercises in common; on a tie, that of the weekday, or none", () => {
    const { deps } = trainerFixture();
    logWorkout(deps, { entries: [{ exercise: "Sentadilla", reps: 5, loadKg: 90 }] });
    expect(deps.workouts.lastSession()?.routineDay).toBeNull();
    activeRoutine(deps);
    const result = logWorkout(deps, {
      entries: [
        { exercise: "Sentadilla", sets: 3, reps: 5, loadKg: 90 },
        { exercise: "Dominadas", sets: 3, reps: 8 },
      ],
    });
    expect(result).toMatchObject({ ok: true, routineDay: "Pierna y torso" });
    expect(deps.workouts.lastSession()?.routineDay).toBe("Pierna y torso");
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] });
    expect(deps.workouts.lastSession()?.routineDay).toBe("Torso");
    // Dominadas is on both days: Thursday 15 is one of them; Wednesday 14 is neither.
    expect(logWorkout(deps, { entries: [{ exercise: "dominada", reps: 8 }] })).toMatchObject({ ok: true, routineDay: "Pierna y torso" });
    expect(logWorkout(deps, { date: "2026-01-14", entries: [{ exercise: "dominada", reps: 8 }] })).toMatchObject({ ok: true, routineDay: null });
  });

  it("marks the answer as injury related only when a warning comes back", () => {
    const { deps } = trainerFixture();
    const onInjuryRelated = vi.fn();
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] }, { onInjuryRelated });
    expect(onInjuryRelated).not.toHaveBeenCalled();
    deps.injuries.record(shoulder, deps.now());
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] }, { onInjuryRelated });
    expect(onInjuryRelated).toHaveBeenCalledOnce();
  });

  it("without the author's training criteria it logs and compares, but gives no suggestion", () => {
    const { deps } = trainerFixture();
    const { training: _training, ...withoutTraining } = TEST_CRITERIA;
    const result = logWorkout({ ...deps, criteria: withoutTraining }, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    expect(result).toMatchObject({ ok: true, exercises: [{ comparison: { trend: "first" }, repRange: null, suggestion: null }] });
  });

  it("logs every call", () => {
    const { deps, lines } = trainerFixture();
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] });
    logWorkout(deps, { entries: [{ exercise: "nada", reps: 8 }] });
    const calls = lines.map((l) => JSON.parse(l)).filter((e) => e.msg === "tool_called" && e.tool === "log_workout");
    expect(calls.map((c) => c.ok)).toEqual([true, false]);
  });
});

describe("log_activity", () => {
  it("records a martial arts session: type, duration and intensity", () => {
    const { deps } = trainerFixture();
    expect(logActivity(deps, { type: "Judo", durationMin: 90, intensity: "high", notes: "Randori" })).toEqual({
      ok: true,
      activityId: 1,
      date: "2026-01-15",
      routineDay: null,
      warnings: [],
    });
    expect(deps.workouts.activities({ fromDate: "2026-01-01" })).toEqual([
      { id: 1, date: "2026-01-15", type: "Judo", durationMin: 90, intensity: "high", notes: "Randori", routineDay: null },
    ]);
  });

  it("keeps the routine day as named in the routine, or infers it from the activity type", () => {
    const { deps } = trainerFixture();
    activeRoutine(deps);
    expect(logActivity(deps, { type: "JUDO", durationMin: 90, intensity: "high" })).toMatchObject({ ok: true, routineDay: "Artes marciales" });
    expect(logActivity(deps, { type: "Randori", durationMin: 60, intensity: "high", routineDay: "artes marciales" })).toMatchObject({
      routineDay: "Artes marciales",
    });
    expect(logActivity(deps, { type: "Carrera", durationMin: 30, intensity: "low" })).toMatchObject({ ok: true, routineDay: null });
    expect(deps.workouts.lastRoutineDay()).toBe("Artes marciales");
  });

  it("warns when its patterns clash with an active injury, and marks the answer as injury related", () => {
    const { deps } = trainerFixture();
    deps.injuries.record(
      { zone: "Muñeca derecha", description: "Duele al apoyar", diagnosed: false, restrictions: { avoidPatterns: ["striking"], avoidMuscleGroups: [] } },
      deps.now(),
    );
    const onInjuryRelated = vi.fn();
    const result = logActivity(deps, { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["striking", "impact"] }, { onInjuryRelated });
    expect(result).toMatchObject({ ok: true, warnings: [expect.stringMatching(/Boxeo.*Muñeca derecha.*golpeo/)] });
    expect(onInjuryRelated).toHaveBeenCalledOnce();
    expect(logActivity(deps, { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["puñetazo"] })).toMatchObject({ ok: false });
  });

  it("uses the local date and rejects a future one or a bad intensity", () => {
    const { deps } = trainerFixture({ now: new Date("2026-01-15T23:30:00Z") });
    expect(logActivity(deps, { type: "Boxeo", durationMin: 60, intensity: "moderate" })).toMatchObject({ ok: true, date: "2026-01-16" });
    expect(logActivity(deps, { date: "2026-01-17", type: "Boxeo", durationMin: 60, intensity: "moderate" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/futura/),
    });
    expect(logActivity(deps, { type: "Boxeo", durationMin: 60, intensity: "extrema" })).toMatchObject({ ok: false });
    expect(deps.workouts.activities({ fromDate: "2000-01-01" })).toHaveLength(1);
  });
});

describe("history and progress", () => {
  it("returns the sessions and activities of the last days", () => {
    const { deps } = trainerFixture();
    logWorkout(deps, { date: "2026-01-01", entries: [{ exercise: "Press banca", reps: 8, loadKg: 70 }] });
    logWorkout(deps, { date: "2026-01-14", entries: [{ exercise: "Sentadilla", sets: 2, reps: 5, loadKg: 90 }] });
    logActivity(deps, { date: "2026-01-13", type: "Judo", durationMin: 90, intensity: "high" });
    const result = getWorkoutHistory(deps, { days: 7 });
    expect(result).toMatchObject({
      ok: true,
      fromDate: "2026-01-08",
      sessions: [{ date: "2026-01-14", sets: [{ exercise: "Sentadilla" }, { exercise: "Sentadilla" }] }],
      activities: [{ date: "2026-01-13", type: "Judo", intensity: "high" }],
    });
    expect(getWorkoutHistory(deps, {})).toMatchObject({ ok: true, fromDate: "2026-01-01", sessions: [{}, {}] });
    expect(getWorkoutHistory(deps, { days: 400 })).toMatchObject({ ok: false });
  });

  it("adds the totals by code: sets and volume per session, sets by muscle group and counts for the period", () => {
    const { deps } = trainerFixture();
    logWorkout(deps, {
      date: "2026-01-12",
      entries: [
        { exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 },
        { exercise: "Dominadas", sets: 3, reps: 8 },
      ],
    });
    logWorkout(deps, {
      date: "2026-01-14",
      entries: [
        { exercise: "Sentadilla", sets: 2, reps: 5, loadKg: 90 },
        { exercise: "press inclinado", sets: 3, reps: 10, loadKg: 22.5 },
      ],
    });
    logActivity(deps, { date: "2026-01-13", type: "Judo", durationMin: 90, intensity: "high" });
    // 4 × 8 × 80 = 2560 (dominadas, bodyweight, add 0); 2 × 5 × 90 = 900 and 3 × 10 × 22.5 = 675: 1575.
    expect(getWorkoutHistory(deps, { days: 7 })).toMatchObject({
      ok: true,
      sessions: [
        { date: "2026-01-12", totalSets: 7, volumeKg: 2560 },
        { date: "2026-01-14", totalSets: 5, volumeKg: 1575 },
      ],
      totals: {
        sessions: 2,
        activities: 1,
        setsByMuscleGroup: [
          { group: "pecho", sets: 7 },
          { group: "espalda", sets: 3 },
          { group: "cuádriceps", sets: 2 },
        ],
      },
    });
  });

  it("returns the progress of an exercise by session, newest first, with top set and volume from code", () => {
    const { deps } = trainerFixture();
    logWorkout(deps, { date: "2026-01-08", entries: [{ exercise: "Press banca", sets: 3, reps: 8, loadKg: 75 }] });
    logWorkout(deps, { date: "2026-01-12", entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 77.5 }] });
    expect(getExerciseProgress(deps, { exercise: "press de banca" })).toEqual({
      ok: true,
      exercise: "Press banca",
      sessions: [
        { date: "2026-01-12", sets: 4, topSet: { reps: 8, loadKg: 77.5, rir: null }, volumeKg: 2480 },
        { date: "2026-01-08", sets: 3, topSet: { reps: 8, loadKg: 75, rir: null }, volumeKg: 1800 },
      ],
    });
    expect(getExerciseProgress(deps, { exercise: "press", limit: 1 })).toMatchObject({ ok: false, unknown: [{ exercise: "press" }] });
  });
});

describe("catalog", () => {
  it("finds an exercise by name or alias, in Spanish, and candidates when it is ambiguous", () => {
    const { deps } = trainerFixture();
    expect(findExercise(deps, { name: "press de banca" })).toEqual({
      ok: true,
      exact: {
        name: "Press banca",
        aliases: ["press de banca"],
        muscleGroup: "pecho",
        secondaryGroups: ["tríceps", "hombros"],
        patterns: ["empuje horizontal"],
      },
      candidates: [],
    });
    expect(findExercise(deps, { name: "press" })).toMatchObject({ ok: true, exact: null, candidates: [{}, {}, {}] });
  });

  it("adds an exercise the user names, and rejects duplicates by name or alias", () => {
    const { deps } = trainerFixture();
    const added = addExercise(deps, { name: "Remo con barra", aliases: ["remo"], muscleGroup: "back", secondaryGroups: ["biceps"], patterns: ["horizontal_pull", "grip"] });
    expect(added).toMatchObject({ ok: true, exercise: { name: "Remo con barra", muscleGroup: "espalda", origin: "user" } });
    expect(deps.exercises.byKey("remo")).toMatchObject({ name: "Remo con barra", patterns: ["horizontal_pull", "grip"] });
    expect(addExercise(deps, { name: "Press de banca", muscleGroup: "chest", patterns: [] })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Ya existe/),
    });
    expect(addExercise(deps, { name: "Banca plana", aliases: ["PRESS BANCA"], muscleGroup: "chest" })).toMatchObject({ ok: false });
    expect(addExercise(deps, { name: "Curl", muscleGroup: "brazo" })).toMatchObject({ ok: false });
    expect(deps.exercises.all()).toHaveLength(7);
  });
});

describe("save_plan (routine)", () => {
  it("rejects a caution written by the trainer: only the code writes it, after the physio's review", () => {
    const { deps } = trainerFixture();
    const withCaution = routine();
    withCaution.days[0]!.exercises[0]!.caution = "Carga moderada";
    expect(saveRoutine(deps, { plan: withCaution, reason: "x" })).toEqual({ ok: false, error: expect.stringMatching(/caution/) });
    const activity = routine();
    activity.days[2]!.activity!.caution = "Sin golpeo";
    expect(saveRoutine(deps, { plan: activity, reason: "x" })).toMatchObject({ ok: false });
    expect(deps.plans.getLatestDraft("training")).toBeNull();
  });

  it("does not offer caution in the input schema of save_plan", () => {
    const { deps } = trainerFixture();
    const schema = JSON.stringify(z.toJSONSchema(createTrainerTools(deps, {}).save_plan.inputSchema as z.ZodType));
    expect(schema).not.toContain("caution");
    expect(schema).toContain("repMin");
  });

  it("saves a valid routine as a draft, with the weekly sets by group and a note for the low ones", () => {
    const { deps } = trainerFixture();
    const result = saveRoutine(deps, { plan: routine(), reason: "Primera rutina" });
    expect(result).toEqual({
      ok: true,
      planId: 1,
      version: 1,
      generic: false,
      weeklySets: [
        { group: "pecho", sets: 6 },
        { group: "espalda", sets: 6 },
        { group: "cuádriceps", sets: 6 },
        { group: "isquiotibiales", sets: 3 },
      ],
      lowVolume: [{ group: "isquiotibiales", sets: 3, min: 6 }],
      volumeRange: { min: 6, max: 20 },
      kind: "new",
      durationWeeks: 7,
      startedOn: null,
      sessionMinutes: expect.any(Array),
      warnings: expect.arrayContaining([expect.stringMatching(/Sin trabajo de/)]),
    });
    expect(deps.plans.get(1)).toMatchObject({
      type: "training",
      status: "draft",
      reason: "Primera rutina",
      content: {
        plan: routine(),
        phase: "Recomposición",
        generic: false,
        weeklySets: { chest: 6, back: 6, quads: 6, hamstrings: 3 },
        lowVolume: [{ group: "hamstrings", sets: 3 }],
        durationWeeks: 7,
        startedOn: null,
      },
    });
  });

  it("rejects a routine that clashes with an active injury, even with its restrictions still pending", () => {
    const { deps } = trainerFixture();
    const injuryId = deps.injuries.record(shoulder, deps.now());
    expect(deps.injuries.get(injuryId)?.restrictionsConfirmed).toBe(false);
    const result = saveRoutine(deps, { plan: routine(), reason: "x" });
    expect(result).toEqual({
      ok: false,
      error: expect.stringMatching(/lesiones activas/),
      conflicts: [
        { day: "Torso", exercise: "Press banca", injuryId, zone: "Hombro derecho", reasons: ["implica empuje horizontal"] },
        { day: "Pierna y torso", exercise: "press inclinado", injuryId, zone: "Hombro derecho", reasons: ["implica empuje horizontal"] },
      ],
    });
    expect(deps.plans.getLatestDraft("training")).toBeNull();
    deps.injuries.resolve(injuryId, "2026-01-15", deps.now());
    expect(saveRoutine(deps, { plan: routine(), reason: "x" })).toMatchObject({ ok: true });
  });

  it("rejects a muscle group above the maximum weekly sets; the maximum itself is fine", () => {
    const { deps } = trainerFixture();
    const plan = routine();
    plan.days[0]!.exercises[0]!.sets = 10;
    plan.days[1]!.exercises[2]!.sets = 10;
    expect(saveRoutine(deps, { plan, reason: "x" })).toMatchObject({ ok: true, weeklySets: [{ group: "pecho", sets: 20 }, {}, {}, {}] });
    plan.days[1]!.exercises.push({ exercise: "Press banca", sets: 1, repMin: 6, repMax: 8 });
    expect(saveRoutine(deps, { plan, reason: "x" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/pecho: 21 series.*20/),
      tooHigh: [{ group: "pecho", sets: 21 }],
    });
    expect(deps.plans.listDrafts("training")).toHaveLength(1);
  });

  it("rejects exercises that are not in the catalog", () => {
    const { deps } = trainerFixture();
    const plan = routine();
    plan.days[0]!.exercises.push({ exercise: "Remo gironda", sets: 3, repMin: 8, repMax: 12 });
    expect(saveRoutine(deps, { plan, reason: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/Remo gironda.*add_exercise/),
      unknown: ["Remo gironda"],
    });
    expect(deps.plans.getLatestDraft("training")).toBeNull();
  });

  it("refuses a tailored routine while the interview is pending, and says the manager must ask first", () => {
    const { deps } = trainerFixture({ smartGoal: false });
    expect(saveRoutine(deps, { plan: routine(), reason: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/entrevista.*objetivo SMART.*genérica/s),
    });
    expect(deps.plans.getLatestDraft("training")).toBeNull();
  });

  it("with the user's yes, saves a generic routine marked as such", () => {
    const { deps } = trainerFixture({ phases: false });
    expect(saveRoutine({ ...deps, generic: true }, { plan: routine(), reason: "x" })).toMatchObject({ ok: true, generic: true });
    expect(deps.plans.getLatestDraft("training")?.content).toMatchObject({ generic: true, phase: "Genérica" });
  });

  it("is not generic once the interview is complete, whatever the flag says", () => {
    const { deps } = trainerFixture();
    expect(saveRoutine({ ...deps, generic: true }, { plan: routine(), reason: "x" })).toMatchObject({ ok: true, generic: false });
  });

  it("explains that the author's training criteria are missing when criteria.json has no training section", () => {
    const { deps } = trainerFixture();
    const { training: _training, ...withoutTraining } = TEST_CRITERIA;
    expect(saveRoutine({ ...deps, criteria: withoutTraining }, { plan: routine(), reason: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/Faltan los criterios de entrenamiento/),
    });
    expect(deps.plans.getLatestDraft("training")).toBeNull();
  });

  it("counts a routine in rotation by its sessions per week: A/B four times a week doubles each day", () => {
    const { deps } = trainerFixture();
    const ab = (sessionsPerWeek?: number) => ({
      days: [
        { name: "Día A", exercises: [{ exercise: "Press banca", sets: 6, repMin: 6, repMax: 8 }, { exercise: "press inclinado", sets: 6, repMin: 8, repMax: 12 }] },
        { name: "Día B", exercises: [{ exercise: "Sentadilla", sets: 6, repMin: 5, repMax: 8 }] },
      ],
      progression: "Doble progresión.",
      ...(sessionsPerWeek === undefined ? {} : { sessionsPerWeek }),
    });
    expect(saveRoutine(deps, { plan: ab(), reason: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/sessionsPerWeek/) });
    // 12 sets of chest a day, each day twice a week: 24, above the maximum of 20.
    expect(saveRoutine(deps, { plan: ab(4), reason: "x" })).toMatchObject({ ok: false, tooHigh: [{ group: "pecho", sets: 24 }] });
    expect(saveRoutine(deps, { plan: ab(2), reason: "x" })).toMatchObject({
      ok: true,
      weeklySets: [
        { group: "pecho", sets: 12 },
        { group: "cuádriceps", sets: 6 },
      ],
    });
  });

  it("rejects a routine whose activity clashes with an active injury by its patterns, and marks it as injury related", () => {
    const { deps } = trainerFixture();
    deps.injuries.record(
      { zone: "Muñeca derecha", description: "Duele al apoyar", diagnosed: false, restrictions: { avoidPatterns: ["striking"], avoidMuscleGroups: [] } },
      deps.now(),
    );
    const plan = routine();
    plan.days[2] = { name: "Boxeo", weekday: "sat", exercises: [], activity: { type: "Boxeo", durationMin: 60, intensity: "high", patterns: ["striking", "impact", "wrist_load"] } };
    const onInjuryRelated = vi.fn();
    expect(saveRoutine(deps, { plan, reason: "x" }, { onInjuryRelated })).toMatchObject({
      ok: false,
      conflicts: [{ day: "Boxeo", exercise: "Boxeo", zone: "Muñeca derecha", reasons: ["implica golpeo"] }],
    });
    expect(onInjuryRelated).toHaveBeenCalledOnce();
  });

  it("explains that the professional criteria are missing, and rejects a malformed routine", () => {
    const { deps } = trainerFixture();
    expect(saveRoutine({ ...deps, criteria: null }, { plan: routine(), reason: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/criterios profesionales/),
    });
    expect(saveRoutine(deps, { plan: { days: [], progression: "x" }, reason: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/days/) });
  });

  it("get_active_plan returns the active routine and the pending draft", () => {
    const { deps } = trainerFixture();
    expect(getActiveRoutine(deps)).toEqual({ ok: true, active: null, draft: null });
    saveRoutine(deps, { plan: routine(), reason: "x" });
    expect(getActiveRoutine(deps)).toMatchObject({ ok: true, active: null, draft: { id: 1, version: 1 } });
    deps.plans.activate(1);
    expect(getActiveRoutine(deps)).toMatchObject({ ok: true, active: { id: 1 }, draft: null });
  });
});

describe("save_plan (routine duration and small variations)", () => {
  const ACTIVATED = new Date("2026-01-15T10:00:00Z");
  const at = (deps: ReturnType<typeof trainerFixture>["deps"], iso: string) => ({ ...deps, now: () => new Date(iso) });
  /** Week 3 of a routine activated on 15 January (days 14 to 20). */
  const WEEK_3 = "2026-01-30T10:00:00Z";
  /** The last day of week 5 and the first of week 6. */
  const WEEK_5 = "2026-02-18T10:00:00Z";
  const WEEK_6 = "2026-02-19T10:00:00Z";

  /** A small variation of routine(): one exercise swapped on the first day and other sets and reps. */
  function variation() {
    const plan = routine();
    plan.days[0]!.exercises[0] = { exercise: "Press militar", sets: 4, repMin: 8, repMax: 10, rir: 2 };
    plan.days[1]!.exercises[0]!.sets = 5;
    return plan;
  }

  /** Another routine altogether: two full body days. */
  function fullBody() {
    return {
      days: [
        { name: "Cuerpo completo A", weekday: "mon" as const, exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }, { exercise: "Dominadas", sets: 4, repMin: 6, repMax: 10 }] },
        { name: "Cuerpo completo B", weekday: "thu" as const, exercises: [{ exercise: "Peso muerto rumano", sets: 4, repMin: 8, repMax: 10 }, { exercise: "Dominadas", sets: 3, repMin: 6, repMax: 10 }] },
      ],
      progression: "Doble progresión.",
    };
  }

  function activate(deps: ReturnType<typeof trainerFixture>["deps"], durationWeeks?: number) {
    const saved = saveRoutine(deps, { plan: routine(), reason: "Primera rutina", durationWeeks });
    if (!saved.ok) throw new Error(saved.error);
    deps.plans.activate(saved.planId, ACTIVATED);
    return saved.planId;
  }

  it("keeps the duration the trainer picks inside the range, the default without one, and rejects one outside it", () => {
    const { deps } = trainerFixture();
    expect(saveRoutine(deps, { plan: routine(), reason: "x", durationWeeks: 8 })).toMatchObject({ ok: true, durationWeeks: 8, kind: "new" });
    expect(deps.plans.getLatestDraft("training")?.content).toMatchObject({ durationWeeks: 8, startedOn: null });
    for (const durationWeeks of [5, 9, 6.5, "7"]) {
      expect(saveRoutine(deps, { plan: routine(), reason: "x", durationWeeks })).toEqual({
        ok: false,
        error: expect.stringMatching(/duración.*entre 6 y 8 semanas/),
      });
    }
    expect(deps.plans.listDrafts("training")).toHaveLength(1);
  });

  it("before the minimum, refuses a new routine and says the week, the minimum and what a small variation allows", () => {
    const { deps } = trainerFixture();
    activate(deps);
    const result = saveRoutine(at(deps, WEEK_3), { plan: fullBody(), reason: "Me aburro" });
    expect(result).toMatchObject({ ok: false });
    const error = result.ok ? "" : result.error;
    expect(error).toMatch(/semana 3/);
    expect(error).toMatch(/semana 6/);
    expect(error).toMatch(/variación pequeña/);
    expect(error).toMatch(/1 ejercicio/);
    expect(error).toMatch(/series, las repeticiones, el RIR y las notas/);
    expect(deps.plans.getLatestDraft("training")).toBeNull();
    expect(saveRoutine(at(deps, WEEK_5), { plan: fullBody(), reason: "x" })).toMatchObject({ ok: false });
  });

  it("before the minimum, accepts a small variation: it keeps the duration and the start of the active routine", () => {
    const { deps } = trainerFixture();
    activate(deps, 8);
    const result = saveRoutine(at(deps, WEEK_3), { plan: variation(), reason: "Cambio el press", durationWeeks: 6 });
    expect(result).toMatchObject({ ok: true, kind: "variation", durationWeeks: 8, startedOn: "2026-01-15" });
    expect(deps.plans.getLatestDraft("training")?.content).toMatchObject({ durationWeeks: 8, startedOn: "2026-01-15" });
  });

  it("counts the weeks of a variation from the first routine of the series, not from its own activation", () => {
    const { deps } = trainerFixture();
    activate(deps);
    const first = saveRoutine(at(deps, WEEK_3), { plan: variation(), reason: "x" });
    deps.plans.activate(first.ok ? first.planId : -1, new Date(WEEK_3));
    // Activated in week 3, but the series began on 15 January: on 18 February it is still week 5.
    expect(saveRoutine(at(deps, WEEK_5), { plan: fullBody(), reason: "x" })).toMatchObject({ ok: false, error: expect.stringMatching(/semana 5/) });
    const again = variation();
    again.days[1]!.exercises[1]!.sets = 4;
    expect(saveRoutine(at(deps, WEEK_5), { plan: again, reason: "x" })).toMatchObject({ ok: true, kind: "variation", startedOn: "2026-01-15" });
  });

  it("from the minimum on, accepts a new routine, which starts its own count when it is activated", () => {
    const { deps } = trainerFixture();
    activate(deps);
    expect(saveRoutine(at(deps, WEEK_6), { plan: fullBody(), reason: "Toca cambiar" })).toMatchObject({ ok: true, kind: "new", durationWeeks: 7, startedOn: null });
    expect(saveRoutine(at(deps, WEEK_6), { plan: variation(), reason: "x" })).toMatchObject({ ok: true, kind: "variation", startedOn: "2026-01-15" });
  });

  it("accepts a new routine before the minimum when the active one clashes with an active injury", () => {
    const { deps } = trainerFixture();
    activate(deps);
    deps.injuries.record(shoulder, new Date("2026-01-20T10:00:00Z"));
    expect(saveRoutine(at(deps, WEEK_3), { plan: fullBody(), reason: "Lesión de hombro" })).toMatchObject({ ok: true, kind: "new" });
  });

  it("accepts a new routine before the minimum when the active phase is no longer the routine's", () => {
    const { deps } = trainerFixture();
    const stored = { plan: routine(), phase: "Definición", generic: false, weeklySets: {}, lowVolume: [], durationWeeks: 7, startedOn: null };
    deps.plans.activate(deps.plans.saveDraft("training", stored, "x", ACTIVATED).id, ACTIVATED);
    expect(saveRoutine(at(deps, WEEK_3), { plan: fullBody(), reason: "Nueva fase" })).toMatchObject({ ok: true, kind: "new" });
  });

  it("accepts a new routine before the minimum when the active one is generic", () => {
    const { deps } = trainerFixture();
    const stored = { plan: routine(), phase: "Genérica", generic: true, weeklySets: {}, lowVolume: [], durationWeeks: 7, startedOn: null };
    deps.plans.activate(deps.plans.saveDraft("training", stored, "x", ACTIVATED).id, ACTIVATED);
    expect(saveRoutine(at(deps, WEEK_3), { plan: variation(), reason: "Ya a medida" })).toMatchObject({ ok: true, kind: "new", startedOn: null });
  });

  it("an active routine saved before durations existed counts from its activation, with the default duration", () => {
    const { deps } = trainerFixture();
    const stored = { plan: routine(), phase: "Recomposición", generic: false, weeklySets: {}, lowVolume: [] };
    deps.plans.activate(deps.plans.saveDraft("training", stored, "x", ACTIVATED).id, ACTIVATED);
    expect(saveRoutine(at(deps, WEEK_3), { plan: fullBody(), reason: "x" })).toMatchObject({ ok: false });
    expect(saveRoutine(at(deps, WEEK_3), { plan: variation(), reason: "x" })).toMatchObject({ ok: true, kind: "variation", durationWeeks: 7, startedOn: "2026-01-15" });
  });
});

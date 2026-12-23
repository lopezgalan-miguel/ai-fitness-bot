import { asSchema } from "ai";
import { describe, expect, it } from "vitest";
import { exerciseSchema, mergeCatalog, type Exercise } from "../../../domain/training.ts";
import {
  addExercise, correctActivity, correctWorkout, createTrainerTools, deleteLog, findExercise, getWorkoutHistory,
  listExercises, logActivity, logWorkout, saveRoutine, type StoredRoutinePlan,
} from "../tools/index.ts";
import { routine, trainerFixture } from "./fixtures.ts";
import { todayWorkout } from "../today.ts";

const make = (value: Partial<Exercise>) => exerciseSchema.parse(value);
const EXTRA = [
  make({ name: "Plancha", muscleGroup: "abs", equipment: "bodyweight", measure: "seconds" }),
  make({ name: "Flexiones", muscleGroup: "chest", equipment: "bodyweight", family: "flexiones", level: 3, patterns: ["horizontal_push"] }),
  make({ name: "Flexiones diamante", muscleGroup: "chest", equipment: "bodyweight", family: "flexiones", level: 4, patterns: ["horizontal_push", "wrist_load"] }),
  make({ name: "Prensa", muscleGroup: "quads", equipment: "machine" }),
  make({ name: "Dominada estricta", muscleGroup: "back", equipment: "bodyweight", needs: ["pull_up_bar"] }),
];
function setup() {
  const fixture = trainerFixture();
  fixture.deps.exercises.upsertSeed(EXTRA);
  return fixture;
}
const shoulder = { zone: "Muñeca", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: ["wrist_load" as const], avoidMuscleGroups: [] } };
const one = (exercise: string, more = {}) => ({ days: [{ name: "A", weekday: "mon", exercises: [{ exercise, sets: 3, repMin: 8, repMax: 12, ...more }] }], progression: "x" });

describe("correcting a log", () => {
  it("replaces the sets of a session instead of adding another", () => {
    const { deps } = setup();
    logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 80 }] });
    const result = correctWorkout(deps, { sessionId: 1, entries: [{ exercise: "Press banca", sets: 4, reps: 8, loadKg: 85 }] });
    expect(result).toMatchObject({ ok: true, sessionId: 1, exercises: [{ suggestion: { loadKg: 85, targetReps: 9 } }] });
    const sessions = deps.workouts.sessions({ fromDate: "2026-01-01" });
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.sets.map((s) => s.loadKg)).toEqual([85, 85, 85, 85]);
  });
  it("changes only the date and keeps the sets", () => {
    const { deps } = setup();
    logWorkout(deps, { notes: "Bien", entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] });
    expect(correctWorkout(deps, { sessionId: 1, date: "2026-01-14" })).toMatchObject({ ok: true, date: "2026-01-14" });
    expect(deps.workouts.sessions({ fromDate: "2026-01-01" })).toMatchObject([{ date: "2026-01-14", notes: "Bien", sets: [{ loadKg: 80 }] }]);
  });
  it("changes nothing with an unknown exercise, a future date or an unknown session", () => {
    const { deps } = setup();
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8, loadKg: 80 }] });
    expect(correctWorkout(deps, { sessionId: 1, entries: [{ exercise: "Nada", reps: 8 }] }).ok).toBe(false);
    expect(correctWorkout(deps, { sessionId: 1, date: "2027-01-01" }).ok).toBe(false);
    expect(correctWorkout(deps, { sessionId: 9, notes: "x" }).ok).toBe(false);
    expect(deps.workouts.sessions({ fromDate: "2026-01-01" })).toMatchObject([{ date: "2026-01-15", sets: [{ loadKg: 80 }] }]);
  });
  it("corrects an activity in place and deletes a log by its id", () => {
    const { deps } = setup();
    logActivity(deps, { type: "Judo", durationMin: 60, intensity: "high" });
    expect(correctActivity(deps, { activityId: 1, durationMin: 90 })).toMatchObject({ ok: true });
    expect(deps.workouts.activities({ fromDate: "2026-01-01" })).toMatchObject([{ type: "Judo", durationMin: 90, intensity: "high" }]);
    expect(deleteLog(deps, { kind: "activity", id: 1 })).toMatchObject({ ok: true });
    expect(deleteLog(deps, { kind: "activity", id: 1 }).ok).toBe(false);
    logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 8 }] });
    expect(deleteLog(deps, { kind: "workout", id: 1 })).toMatchObject({ ok: true });
    expect(deps.workouts.sessions({ fromDate: "2026-01-01" })).toEqual([]);
  });
});

describe("a workout told in several messages", () => {
  it("counts once, and is not compared with itself", () => {
    const { deps } = setup();
    logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 2, reps: 8, loadKg: 80 }] });
    const second = logWorkout(deps, { entries: [{ exercise: "Press banca", sets: 2, reps: 7, loadKg: 80 }] });
    expect(second).toMatchObject({ ok: true, exercises: [{ previousDate: null, comparison: { trend: "first" } }] });
    expect(getWorkoutHistory(deps, {})).toMatchObject({ totals: { sessions: 1 } });
  });
});

describe("the rep range of an exercise that comes twice a week", () => {
  const plan = {
    days: [
      { name: "Fuerza", weekday: "mon", exercises: [{ exercise: "Sentadilla", sets: 5, repMin: 3, repMax: 5 }] },
      { name: "Volumen", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 8, repMax: 12 }] },
    ],
    progression: "x",
  };
  it("is that of its day, told or deduced from the weekday", () => {
    const { deps } = setup();
    const saved = saveRoutine(deps, { plan, reason: "x" });
    if (!saved.ok) throw new Error(saved.error);
    deps.plans.activate(saved.planId);
    const entries = [{ exercise: "Sentadilla", sets: 4, reps: 8, loadKg: 80 }];
    const expected = { ok: true, routineDay: "Volumen", exercises: [{ repRange: { min: 8, max: 12 }, suggestion: { loadKg: 80, targetReps: 9 } }] };
    expect(logWorkout(deps, { routineDay: "volumen", entries })).toMatchObject(expected);
    // 2026-01-15 is a Thursday.
    expect(logWorkout(deps, { entries })).toMatchObject(expected);
  });
});

describe("exercises measured in seconds", () => {
  it("are planned, shown, logged and progressed in seconds", () => {
    const { deps } = setup();
    const saved = saveRoutine(deps, { plan: { ...one("Plancha", { repMin: 30, repMax: 60 }), days: [{ name: "A", weekday: "thu", exercises: [{ exercise: "Plancha", sets: 3, repMin: 30, repMax: 60 }] }] }, reason: "x" });
    if (!saved.ok) throw new Error(saved.error);
    deps.plans.activate(saved.planId);
    expect(todayWorkout({ plans: deps.plans, workouts: deps.workouts, timezone: deps.timezone, now: deps.now() })).toContain("Plancha: 3 × 30–60 s");
    const result = logWorkout(deps, { entries: [{ exercise: "Plancha", sets: 3, reps: 45 }] });
    expect(result).toMatchObject({ ok: true, exercises: [{ unit: "seconds", suggestion: { targetReps: 50, reason: expect.stringMatching(/50 segundos/) } }] });
  });
  it("add no kilos to the volume, and only they go past the limit of reps", () => {
    const { deps } = setup();
    logWorkout(deps, { entries: [{ exercise: "Plancha", reps: 120, loadKg: 10 }] });
    expect(getWorkoutHistory(deps, {})).toMatchObject({ sessions: [{ volumeKg: 0, sets: [{ unit: "seconds" }] }] });
    expect(logWorkout(deps, { entries: [{ exercise: "Press banca", reps: 120 }] }).ok).toBe(false);
    expect(saveRoutine(deps, { plan: one("Press banca", { repMin: 60, repMax: 90 }), reason: "x" }).ok).toBe(false);
  });
});

describe("bodyweight progression", () => {
  it("moves to the next variant at the top of the range, unless an injury rules it out", () => {
    const { deps } = setup();
    const entries = [{ exercise: "Flexiones", sets: 3, reps: 12 }];
    expect(logWorkout(deps, { entries })).toMatchObject({ exercises: [{ suggestion: { loadKg: null, targetReps: 8, nextExercise: "Flexiones diamante" } }] });
    deps.injuries.record(shoulder);
    const limited = logWorkout(deps, { entries });
    expect(limited).toMatchObject({ exercises: [{ suggestion: { targetReps: 12 } }] });
    expect(JSON.stringify(limited)).not.toContain("diamante");
  });
});

describe("the material", () => {
  it("add_exercise keeps it through the tool's own schema", async () => {
    const { deps } = setup();
    const tools = createTrainerTools(deps, {});
    const input = { name: "Press Arnold", muscleGroup: "shoulders", patterns: ["overhead"], equipment: "dumbbell", measure: "reps" };
    const checked = await asSchema(tools.add_exercise.inputSchema).validate!(input);
    if (!checked.success) throw checked.error;
    expect(addExercise(deps, checked.value)).toMatchObject({ ok: true, exercise: { equipment: "mancuernas" } });
  });
  it("rejects a routine with what the user does not have, and a gym has it all", () => {
    const { deps } = setup();
    const save = (exercise: string, availableEquipment: string[]) => saveRoutine(deps, { plan: one(exercise), reason: "x", availableEquipment });
    expect(save("Prensa", ["dumbbell"])).toMatchObject({ ok: false, error: expect.stringMatching(/Prensa.*máquina/) });
    expect(save("Dominada estricta", [])).toMatchObject({ ok: false, error: expect.stringMatching(/barra de dominadas/) });
    expect(save("Dominada estricta", ["pull_up_bar"]).ok).toBe(true);
    expect(save("Prensa", ["gym"]).ok).toBe(true);
    expect(save("Flexiones", []).ok).toBe(true);
    expect(save("Flexiones", ["cohete"]).ok).toBe(false);
  });
});

describe("list_exercises", () => {
  it("gives what can be done with the material, by group, without what an injury rules out", () => {
    const { deps } = setup();
    deps.injuries.record(shoulder);
    const result = listExercises(deps, { availableEquipment: [], muscleGroup: "chest" });
    expect(result).toMatchObject({ ok: true, excludedByInjury: 1 });
    const text = JSON.stringify(result);
    expect(text).toContain("Flexiones");
    expect(text).not.toMatch(/diamante|mancuernas/);
  });
  it("find_exercise also finds a plural", () => {
    const { deps } = setup();
    expect(findExercise(deps, { name: "sentadillas" })).toMatchObject({ candidates: [{ name: "Sentadilla" }] });
  });
});

describe("the review of a saved routine", () => {
  it("comes back with the draft and is stored with its goal and material", () => {
    const { deps } = setup();
    const saved = saveRoutine(deps, { plan: one("Press banca"), reason: "x", goal: "fat_loss", availableEquipment: ["gym"] });
    expect(saved).toMatchObject({ ok: true, warnings: expect.arrayContaining([expect.stringMatching(/Sin trabajo de/)]) });
    if (!saved.ok) return;
    expect(deps.plans.get(saved.planId)?.content as StoredRoutinePlan).toMatchObject({ goal: "fat_loss", availableEquipment: ["gym"] });
    expect(saveRoutine(deps, { plan: routine(), reason: "x", goal: "volar" }).ok).toBe(false);
  });
  it("keeps the detail of an activity and shows it", () => {
    const { deps } = setup();
    const activity = { type: "Series", durationMin: 40, intensity: "high", details: "6 × 400 m, 2 min suaves" };
    const saved = saveRoutine(deps, { plan: { days: [{ name: "A", weekday: "thu", activity }], progression: "x" }, reason: "x" });
    if (!saved.ok) throw new Error(saved.error);
    deps.plans.activate(saved.planId);
    expect(todayWorkout({ plans: deps.plans, workouts: deps.workouts, timezone: deps.timezone, now: deps.now() })).toContain("6 × 400 m");
  });
});

describe("the base catalog under the author's list", () => {
  it("the author's exercise wins, and takes from the base only what it lacks", () => {
    const base = [make({ name: "Plancha", aliases: ["plank", "tabla"], muscleGroup: "abs", measure: "seconds" }), make({ name: "Salto", muscleGroup: "quads" })];
    const own = [make({ name: "plancha", muscleGroup: "shoulders" }), make({ name: "Otra", aliases: ["tabla"], muscleGroup: "abs" })];
    const merged = mergeCatalog(base, own);
    expect(merged).toMatchObject([{ name: "plancha", muscleGroup: "shoulders", measure: "seconds", aliases: ["plank"] }, { name: "Otra" }, { name: "Salto" }]);
  });
});

import { describe, expect, it, vi } from "vitest";
import { exerciseSchema, type Exercise } from "../../src/domain/training.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../src/storage/repos/injuries-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";

// Fictitious users and data.
const USER_ID = 111111111;
const OTHER = 333333333;
const NOW = new Date("2026-12-01T18:00:00Z");

const ex = (value: Partial<Exercise> & { name: string; muscleGroup: Exercise["muscleGroup"] }): Exercise => exerciseSchema.parse(value);
const bench = ex({ name: "Press banca", aliases: ["press de banca"], muscleGroup: "chest", secondaryGroups: ["triceps"], patterns: ["horizontal_push"] });
const benchIncline = ex({ name: "Press banca inclinado", muscleGroup: "chest", patterns: ["horizontal_push"] });
const pullUp = ex({ name: "Dominadas", aliases: ["dominada"], muscleGroup: "back", patterns: ["vertical_pull", "grip"] });

describe("ExercisesRepo", () => {
  it("loads the seed and finds an exercise by id, by name or by alias, ignoring accents and case", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([bench, pullUp], NOW);
    const found = repo.byKey("PRESS DE BANCA");
    expect(found).toEqual({ ...bench, id: expect.any(Number), origin: "seed" });
    expect(repo.get(found!.id)).toEqual(found);
    expect(repo.byKey("Dominadas")).toMatchObject({ name: "Dominadas", patterns: ["vertical_pull", "grip"] });
    expect(repo.byKey("remo")).toBeNull();
    expect(repo.get(999)).toBeNull();
    expect(repo.all().map((e) => e.name)).toEqual(["Press banca", "Dominadas"]);
  });

  it("keeps the equipment of an exercise, from the seed and from the trainer", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([{ ...bench, equipment: "barbell" }], NOW);
    repo.add(ex({ name: "Press con mancuernas", muscleGroup: "chest", equipment: "dumbbell" }), NOW);
    expect(repo.byKey("press banca")?.equipment).toBe("barbell");
    expect(repo.byKey("press con mancuernas")?.equipment).toBe("dumbbell");
    repo.upsertSeed([bench], NOW);
    expect(repo.byKey("press banca")).not.toHaveProperty("equipment");
  });

  it("keeps the exercises the user added when the seed is loaded again, and updates the seed ones", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([bench], NOW);
    const own = repo.add(pullUp, NOW);
    expect(own).toMatchObject({ name: "Dominadas", origin: "user" });
    repo.upsertSeed([{ ...bench, secondaryGroups: ["triceps", "shoulders"] }, { ...pullUp, muscleGroup: "biceps" }], NOW);
    expect(repo.byKey("press banca")?.secondaryGroups).toEqual(["triceps", "shoulders"]);
    expect(repo.byKey("dominadas")).toMatchObject({ muscleGroup: "back", origin: "user" });
  });

  it("refuses to add an exercise whose name or alias is already a name or alias", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.add(bench, NOW);
    expect(() => repo.add(ex({ name: "PRESS BANCA", muscleGroup: "chest" }), NOW)).toThrow(/Press banca|PRESS BANCA/);
    expect(() => repo.add(ex({ name: "Press de banca", muscleGroup: "chest" }), NOW)).toThrow();
    expect(() => repo.add(ex({ name: "Banca plana", aliases: ["press banca"], muscleGroup: "chest" }), NOW)).toThrow();
    expect(repo.all()).toHaveLength(1);
  });

  it("searches: exact by name or alias, and candidates that contain every word", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([bench, benchIncline, pullUp], NOW);
    const exact = repo.search("press de banca");
    expect(exact.exact?.name).toBe("Press banca");
    const partial = repo.search("banca press");
    expect(partial.exact).toBeNull();
    expect(partial.candidates.map((e) => e.name)).toEqual(["Press banca", "Press banca inclinado"]);
    expect(repo.search("sentadilla")).toEqual({ exact: null, candidates: [] });
  });

  it("returns at most five candidates", () => {
    const repo = new ExercisesRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([1, 2, 3, 4, 5, 6, 7].map((i) => ex({ name: `Curl ${i}`, muscleGroup: "biceps" })), NOW);
    expect(repo.search("curl").candidates).toHaveLength(5);
  });

  it("keeps users apart", () => {
    const db = openDatabase(":memory:");
    new ExercisesRepo(db, USER_ID).upsertSeed([bench], NOW);
    expect(new ExercisesRepo(db, OTHER).byKey("press banca")).toBeNull();
    expect(() => new ExercisesRepo(db, OTHER).add(bench, NOW)).not.toThrow();
  });
});

describe("WorkoutsRepo", () => {
  function setup() {
    const db = openDatabase(":memory:");
    const exercises = new ExercisesRepo(db, USER_ID);
    exercises.upsertSeed([bench, pullUp], NOW);
    const benchId = exercises.byKey("press banca")!.id;
    const pullUpId = exercises.byKey("dominadas")!.id;
    return { db, repo: new WorkoutsRepo(db, USER_ID), benchId, pullUpId };
  }
  const four = (exerciseId: number, reps: number, loadKg: number | null) =>
    [1, 2, 3, 4].map((setNumber) => ({ exerciseId, setNumber, reps, loadKg, rir: null }));

  it("logs a session with its sets and lists it with the exercise names", () => {
    const { repo, benchId, pullUpId } = setup();
    const id = repo.logSession(
      { date: "2026-12-01", routineDay: "Torso", notes: "Buen día", perceivedEffort: 8, sets: [...four(benchId, 8, 80), { exerciseId: pullUpId, setNumber: 1, reps: 10, loadKg: null, rir: 2 }] },
      NOW,
    );
    const [session] = repo.sessions({ fromDate: "2026-12-01" });
    expect(session).toMatchObject({ id, date: "2026-12-01", routineDay: "Torso", notes: "Buen día", perceivedEffort: 8 });
    expect(session?.sets).toHaveLength(5);
    expect(session?.sets[0]).toEqual({ exercise: "Press banca", setNumber: 1, reps: 8, loadKg: 80, rir: null });
    expect(session?.sets[4]).toEqual({ exercise: "Dominadas", setNumber: 1, reps: 10, loadKg: null, rir: 2 });
    expect(repo.sessions({ fromDate: "2026-12-02" })).toEqual([]);
  });

  it("saves nothing when a set is wrong", () => {
    const { repo, benchId } = setup();
    expect(() => repo.logSession({ date: "2026-12-01", sets: [...four(benchId, 8, 80), { exerciseId: 999, setNumber: 5, reps: 8, loadKg: 80 }] }, NOW)).toThrow();
    expect(repo.sessions({ fromDate: "2000-01-01" })).toEqual([]);
    expect(repo.lastSession()).toBeNull();
  });

  it("finds the previous sets of an exercise by date, even if logged out of order", () => {
    const { repo, benchId, pullUpId } = setup();
    const monday = repo.logSession({ date: "2026-11-23", routineDay: "Torso", sets: four(benchId, 8, 75) }, NOW);
    const thursday = repo.logSession({ date: "2026-11-26", sets: [{ exerciseId: pullUpId, setNumber: 1, reps: 10, loadKg: null }] }, NOW);
    const later = repo.logSession({ date: "2026-11-30", routineDay: "Torso", sets: four(benchId, 8, 80) }, NOW);
    const forgotten = repo.logSession({ date: "2026-11-20", sets: four(benchId, 6, 70) }, NOW);

    expect(repo.previousSetsFor(benchId, later)).toEqual({ sessionId: monday, date: "2026-11-23", sets: four(benchId, 8, 75).map(({ reps, loadKg, rir }) => ({ reps, loadKg, rir })) });
    expect(repo.previousSetsFor(benchId, monday)?.sessionId).toBe(forgotten);
    expect(repo.previousSetsFor(benchId, forgotten)).toBeNull();
    expect(repo.previousSetsFor(pullUpId, thursday)).toBeNull();
    expect(repo.lastSession()).toEqual({ id: later, date: "2026-11-30", routineDay: "Torso" });
  });

  it("takes two sessions of the same day as one workout: neither is the previous of the other", () => {
    const { repo, benchId } = setup();
    const first = repo.logSession({ date: "2026-12-01", sets: four(benchId, 8, 80) }, NOW);
    const second = repo.logSession({ date: "2026-12-01", routineDay: "Extra", sets: four(benchId, 10, 60) }, NOW);
    expect(repo.previousSetsFor(benchId, second)).toBeNull();
    expect(first).toBeLessThan(second);
    expect(repo.lastSession()?.id).toBe(second);
  });

  it("gives the progress of an exercise, newest first, up to a limit", () => {
    const { repo, benchId } = setup();
    repo.logSession({ date: "2026-11-23", sets: four(benchId, 8, 75) }, NOW);
    repo.logSession({ date: "2026-11-30", sets: four(benchId, 8, 77.5) }, NOW);
    repo.logSession({ date: "2026-11-26", sets: four(benchId, 8, 76) }, NOW);
    const progress = repo.exerciseProgress(benchId, 2);
    expect(progress.map((p) => p.date)).toEqual(["2026-11-30", "2026-11-26"]);
    expect(progress[0]?.sets[0]).toEqual({ reps: 8, loadKg: 77.5, rir: null });
  });

  it("logs activities such as martial arts and lists them from a date", () => {
    const { repo } = setup();
    const id = repo.logActivity({ date: "2026-12-01", type: "Kickboxing", durationMin: 60, intensity: "high", notes: "Sparring" }, NOW);
    repo.logActivity({ date: "2026-11-10", type: "Carrera", durationMin: 30, intensity: "moderate" }, NOW);
    expect(repo.activities({ fromDate: "2026-11-20" })).toEqual([
      { id, date: "2026-12-01", type: "Kickboxing", durationMin: 60, intensity: "high", notes: "Sparring", routineDay: null },
    ]);
  });

  it("keeps the routine day of an activity", () => {
    const { repo } = setup();
    repo.logActivity({ date: "2026-12-01", type: "Judo", durationMin: 90, intensity: "high", routineDay: "Artes marciales" }, NOW);
    expect(repo.activities({ fromDate: "2026-12-01" })[0]?.routineDay).toBe("Artes marciales");
  });

  it("the last routine day is the newest by date, then by creation, among sessions and activities that have one", () => {
    const { repo, benchId } = setup();
    expect(repo.lastRoutineDay()).toBeNull();
    repo.logSession({ date: "2026-12-01", routineDay: "Día A", sets: four(benchId, 8, 80) }, new Date("2026-12-01T18:00:00Z"));
    expect(repo.lastRoutineDay()).toBe("Día A");
    repo.logActivity({ date: "2026-12-02", type: "Judo", durationMin: 90, intensity: "high", routineDay: "Día B" }, new Date("2026-12-02T18:00:00Z"));
    expect(repo.lastRoutineDay()).toBe("Día B");
    // Logged later, but for an earlier date: the date decides.
    repo.logSession({ date: "2026-11-30", routineDay: "Día C", sets: four(benchId, 8, 80) }, new Date("2026-12-03T09:00:00Z"));
    expect(repo.lastRoutineDay()).toBe("Día B");
    // Same date: the one logged later.
    repo.logSession({ date: "2026-12-02", routineDay: "Día A", sets: four(benchId, 8, 80) }, new Date("2026-12-03T10:00:00Z"));
    expect(repo.lastRoutineDay()).toBe("Día A");
    // Without a routine day, a log does not move the rotation.
    repo.logActivity({ date: "2026-12-04", type: "Carrera", durationMin: 30, intensity: "low" }, new Date("2026-12-04T10:00:00Z"));
    repo.logSession({ date: "2026-12-04", sets: four(benchId, 8, 80) }, new Date("2026-12-04T11:00:00Z"));
    expect(repo.lastRoutineDay()).toBe("Día A");
  });

  it("discards the sessions, with their sets, and the activities logged from a moment on, only for this user", () => {
    const { db, repo, benchId } = setup();
    const before = new Date("2026-12-01T10:00:00Z");
    const turn = new Date("2026-12-01T12:00:00Z");
    const kept = repo.logSession({ date: "2026-12-01", sets: four(benchId, 8, 80) }, before);
    repo.logActivity({ date: "2026-12-01", type: "Judo", durationMin: 90, intensity: "high" }, before);
    repo.logSession({ date: "2026-12-01", routineDay: "Torso", sets: four(benchId, 8, 82.5) }, turn);
    repo.logActivity({ date: "2026-12-01", type: "Boxeo", durationMin: 60, intensity: "high" }, new Date("2026-12-01T12:01:00Z"));
    const other = new WorkoutsRepo(db, OTHER);
    other.logActivity({ date: "2026-12-01", type: "Carrera", durationMin: 30, intensity: "low" }, turn);

    repo.discardSince(turn);
    expect(repo.sessions({ fromDate: "2000-01-01" }).map((s) => s.id)).toEqual([kept]);
    expect(repo.activities({ fromDate: "2000-01-01" }).map((a) => a.type)).toEqual(["Judo"]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM workout_sets").get()?.n).toBe(4);
    expect(other.activities({ fromDate: "2000-01-01" })).toHaveLength(1);
  });

  it("never reads another user's sets through a session of this user", () => {
    const { db, repo, benchId } = setup();
    const session = repo.logSession({ date: "2026-12-01", sets: four(benchId, 8, 80) }, NOW);
    const later = repo.logSession({ date: "2026-12-02", sets: four(benchId, 8, 80) }, NOW);
    const pullUpOnly = repo.logSession({ date: "2026-11-28", sets: [] }, NOW);
    // A set of another user pointing at this user's session (corrupt data): it must not count.
    db.prepare("INSERT INTO workout_sets (user_id, session_id, exercise_id, set_number, reps, load_kg) VALUES (?, ?, ?, 1, 5, 50)").run(
      OTHER,
      pullUpOnly,
      benchId,
    );
    expect(repo.previousSetsFor(benchId, session)).toBeNull();
    expect(repo.exerciseProgress(benchId, 5).map((p) => p.sessionId)).toEqual([later, session]);
  });

  it("keeps users apart", () => {
    const { db, repo, benchId } = setup();
    repo.logSession({ date: "2026-12-01", sets: four(benchId, 8, 80) }, NOW);
    repo.logActivity({ date: "2026-12-01", type: "Judo", durationMin: 90, intensity: "high" }, NOW);
    const other = new WorkoutsRepo(db, OTHER);
    expect(other.sessions({ fromDate: "2000-01-01" })).toEqual([]);
    expect(other.activities({ fromDate: "2000-01-01" })).toEqual([]);
    expect(other.lastSession()).toBeNull();
    expect(other.exerciseProgress(benchId, 5)).toEqual([]);
  });
});

describe("InjuriesRepo", () => {
  const knee = {
    zone: "Rodilla izquierda",
    description: "Molestia al bajar escaleras",
    diagnosed: false,
    restrictions: { avoidPatterns: ["impact" as const, "lunge" as const], avoidMuscleGroups: [] },
  };

  it("records an injury as active with its restrictions pending confirmation", () => {
    const repo = new InjuriesRepo(openDatabase(":memory:"), USER_ID);
    const id = repo.record({ ...knee, startedOn: "2026-11-20" }, NOW);
    expect(repo.get(id)).toEqual({
      id,
      zone: "Rodilla izquierda",
      description: "Molestia al bajar escaleras",
      diagnosed: false,
      diagnosis: null,
      restrictions: { avoidPatterns: ["impact", "lunge"], avoidMuscleGroups: [] },
      restrictionsConfirmed: false,
      status: "active",
      startedOn: "2026-11-20",
      resolvedOn: null,
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
    expect(repo.get(999)).toBeNull();
  });

  it("confirms the restrictions, and sends them back to pending when they change", () => {
    const repo = new InjuriesRepo(openDatabase(":memory:"), USER_ID);
    const id = repo.record(knee, NOW);
    const later = new Date("2026-12-02T09:00:00Z");
    repo.confirmRestrictions(id, later);
    expect(repo.get(id)).toMatchObject({ restrictionsConfirmed: true, updatedAt: later.toISOString() });

    repo.update(id, { diagnosed: true, diagnosis: "Condromalacia" }, later);
    expect(repo.get(id)).toMatchObject({ diagnosed: true, diagnosis: "Condromalacia", restrictionsConfirmed: true });

    repo.update(id, { restrictions: knee.restrictions }, later);
    expect(repo.get(id)?.restrictionsConfirmed).toBe(true);

    const updated = repo.update(id, { restrictions: { avoidPatterns: ["impact"], avoidMuscleGroups: ["quads"], notes: "Sin dolor" } }, later);
    expect(updated).toMatchObject({ restrictions: { avoidPatterns: ["impact"], avoidMuscleGroups: ["quads"], notes: "Sin dolor" }, restrictionsConfirmed: false });
    expect(repo.update(999, { description: "x" }, later)).toBeNull();
  });

  it("resolves an injury and lists active ones apart from all", () => {
    const repo = new InjuriesRepo(openDatabase(":memory:"), USER_ID);
    const kneeId = repo.record(knee, NOW);
    const wristId = repo.record({ ...knee, zone: "Muñeca derecha", restrictions: { avoidPatterns: ["wrist_load"], avoidMuscleGroups: [] } }, NOW);
    repo.resolve(kneeId, "2026-12-10", new Date("2026-12-10T10:00:00Z"));
    expect(repo.get(kneeId)).toMatchObject({ status: "resolved", resolvedOn: "2026-12-10" });
    expect(repo.listActive().map((i) => i.id)).toEqual([wristId]);
    expect(repo.list().map((i) => i.id)).toEqual([kneeId, wristId]);
  });

  it("changes and resolves an injury in one transaction: all or nothing", () => {
    const repo = new InjuriesRepo(openDatabase(":memory:"), USER_ID);
    const id = repo.record(knee, NOW);
    const later = new Date("2026-12-10T10:00:00Z");
    expect(repo.updateAndResolve(id, { description: "Ya no molesta" }, "2026-12-10", later)).toMatchObject({
      description: "Ya no molesta",
      status: "resolved",
      resolvedOn: "2026-12-10",
    });

    const other = repo.record(knee, NOW);
    vi.spyOn(repo, "resolve").mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(() => repo.updateAndResolve(other, { description: "Cambiada" }, "2026-12-10", later)).toThrow("disk full");
    expect(repo.get(other)).toMatchObject({ description: "Molestia al bajar escaleras", status: "active" });
    expect(repo.updateAndResolve(999, { description: "x" }, null, later)).toBeNull();
  });

  it("keeps users apart", () => {
    const db = openDatabase(":memory:");
    const id = new InjuriesRepo(db, USER_ID).record(knee, NOW);
    const other = new InjuriesRepo(db, OTHER);
    expect(other.get(id)).toBeNull();
    expect(other.list()).toEqual([]);
    other.resolve(id, "2026-12-10", NOW);
    other.confirmRestrictions(id, NOW);
    expect(new InjuriesRepo(db, USER_ID).get(id)).toMatchObject({ status: "active", restrictionsConfirmed: false });
  });
});

import { describe, expect, it } from "vitest";
import { BASE_EXERCISES } from "../../src/domain/base-exercises.ts";
import { routineWarnings, type RoutineContext } from "../../src/domain/routine-rules.ts";
import { exerciseKey, exerciseSchema, type Exercise, type RoutinePlan } from "../../src/domain/training.ts";

const ex = (name: string, muscleGroup: Exercise["muscleGroup"], more: Partial<Exercise> = {}): Exercise => ({
  name, muscleGroup, aliases: [], secondaryGroups: [], patterns: [], ...more,
});
const list = [
  ex("Press", "chest", { secondaryGroups: ["shoulders"] }),
  ex("Remo", "back"),
  ex("Sentadilla", "quads"),
  ex("Bisagra", "hamstrings"),
  ex("Plancha", "abs"),
  ex("Salto", "quads", { explosive: true, patterns: ["impact"] }),
];
const catalog = (name: string) => list.find((e) => exerciseKey(e.name) === exerciseKey(name)) ?? null;
type Day = RoutinePlan["days"][number];
const day = (weekday: Day["weekday"], names: string[], activity?: Day["activity"], sets = 3): Day => ({
  name: `Día ${weekday}`, weekday, ...(activity === undefined ? {} : { activity }),
  exercises: names.map((exercise) => ({ exercise, sets, repMin: 8, repMax: 12 })),
});
const plan = (...days: Day[]): RoutinePlan => ({ days, progression: "Doble progresión" });
const FULL = ["Press", "Remo", "Sentadilla", "Bisagra", "Plancha"];
const walk = { type: "Caminar", durationMin: 75, intensity: "moderate" as const };
const run = (p: RoutinePlan, context = {}) => routineWarnings(p, catalog, context).join("\n");

describe("the code's review of a routine", () => {
  it("has nothing to say about a balanced week", () => {
    expect(routineWarnings(plan(day("mon", FULL), day("wed", [], walk), day("fri", FULL), day("sat", [], walk)), catalog, { goal: "fat_loss", experience: "beginner" })).toEqual([]);
  });
  it("names the large groups nobody trains", () => {
    expect(run(plan(day("mon", ["Press"]), day("thu", ["Press"])))).toMatch(/Sin trabajo de: espalda, cuádriceps, isquiotibiales y glúteos, abdomen/);
  });
  it("names the large groups trained once a week, and counts a rotation by its sessions", () => {
    expect(run(plan(day("mon", FULL), day("thu", ["Press", "Remo", "Sentadilla"])))).toMatch(/Solo una vez por semana: isquiotibiales y glúteos/);
    const rotating = { ...plan({ ...day("mon", FULL), weekday: undefined }), sessionsPerWeek: 3 };
    expect(run(rotating)).not.toMatch(/Solo una vez/);
  });
  it("asks for 48 hours between hard work of the same group, Sunday and Monday included", () => {
    expect(run(plan(day("mon", FULL), day("tue", ["Press"])))).toMatch(/Día mon y Día tue.*pecho/);
    expect(run(plan(day("sun", FULL), day("mon", FULL)))).toMatch(/Día sun y Día mon/);
  });
  it("asks for a rest day; a walk leaves the day free, a long or hard session does not", () => {
    const week = (last: Day) => plan(...(["mon", "tue", "wed", "thu", "fri", "sat"] as const).map((d) => day(d, ["Plancha"])), last);
    const free = /día sin entreno exigente/;
    expect(run(week(day("sun", [], { ...walk, durationMin: 90 })))).toMatch(free);
    expect(run(week(day("sun", [], { ...walk, durationMin: 45, patterns: ["striking"] })))).toMatch(free);
    expect(run(week(day("sun", [], { ...walk, durationMin: 45 })))).not.toMatch(free);
    expect(run(week(day("sun", [], { ...walk, durationMin: 90, intensity: "low" })))).not.toMatch(free);
  });
  it("lets a walk go on a day the user does not train", () => {
    const walking = plan(day("mon", FULL), day("sun", [], { ...walk, durationMin: 45 }));
    expect(run(walking, { trainingDays: ["mon"] })).not.toMatch(/días disponibles/);
  });
  it("asks for enough sets to keep the muscle when losing fat, but not of a beginner", () => {
    const two = plan(day("mon", FULL), day("thu", FULL));
    expect(run(two, { goal: "fat_loss", experience: "intermediate" })).toMatch(/10 series.*pecho \(6\)/);
    expect(run(two, { goal: "fat_loss", experience: "beginner" })).not.toMatch(/10 series/);
  });
  it("warns of heavy legs the day before a hard session", () => {
    const sport = { type: "Kickboxing", durationMin: 75, intensity: "high" as const };
    expect(run(plan(day("mon", FULL), day("tue", [], sport), day("fri", FULL)))).toMatch(/Pierna exigente en Día mon.*Kickboxing/);
  });
  it("counts the aerobic minutes, vigorous ones twice", () => {
    expect(run(plan(day("mon", FULL), day("thu", FULL)))).toMatch(/0 minutos.*150/);
    expect(run(plan(day("mon", FULL), day("thu", FULL), day("sat", [], { ...walk, intensity: "high" })))).not.toMatch(/aeróbica/);
  });
  it("warns of days the user cannot train, a repeated exercise, long sessions and too much for a beginner", () => {
    expect(run(plan(day("mon", FULL), day("thu", FULL)), { trainingDays: ["mon"] })).toMatch(/no está entre los días disponibles.*Día thu/i);
    expect(run(plan(day("mon", ["Press", "Press"])))).toMatch(/repite Press/);
    expect(run(plan(day("mon", FULL, undefined, 6)))).toMatch(/30 series/);
    expect(run(plan(day("mon", FULL, undefined, 5), day("thu", FULL, undefined, 5)), { experience: "beginner", defaultSets: 8 })).toMatch(/principiante.*pecho \(10\)/);
  });
  it("checks what each goal needs", () => {
    const two = plan(day("mon", FULL), day("thu", FULL));
    expect(run(plan(day("mon", FULL)), { goal: "fat_loss" })).toMatch(/dos días de fuerza/);
    expect(run(two, { goal: "muscle" })).toMatch(/10 series.*pecho/);
    expect(run(two, { goal: "strength", experience: "advanced" })).toMatch(/6 repeticiones o menos/);
    expect(run(two, { goal: "strength", experience: "beginner" })).not.toMatch(/6 repeticiones o menos/);
    for (const goal of ["power", "martial_arts"]) expect(run(two, { goal })).toMatch(/explosivo/);
    for (const goal of ["endurance", "running"]) expect(run(two, { goal })).toMatch(/dos sesiones/);
    const hard = { type: "Series", durationMin: 40, intensity: "high" as const };
    expect(run(plan(day("mon", FULL), day("wed", [], hard), day("fri", [], hard)), { goal: "running" })).toMatch(/mitad/);
    const jumping = plan(day("mon", [...FULL, "Salto"]), day("thu", FULL));
    expect(run(jumping, { goal: "power" })).not.toMatch(/explosivo/);
  });
});

describe("the base catalog", () => {
  const keys = BASE_EXERCISES.flatMap((e) => [e.name, ...e.aliases].map(exerciseKey));
  it("has no repeated name or alias", () => expect(new Set(keys).size).toBe(keys.length));
  it("trains every large group with nothing but the body", () => {
    const free = BASE_EXERCISES.filter((e) => e.equipment === "bodyweight" && e.needs === undefined);
    for (const group of ["chest", "back", "shoulders", "quads", "hamstrings", "glutes", "abs", "calves"]) {
      expect(free.filter((e) => e.muscleGroup === group).length, group).toBeGreaterThan(1);
    }
  });
  it("orders each family of variants by level, without ties", () => {
    const families = Map.groupBy(BASE_EXERCISES.filter((e) => e.family !== undefined), (e) => e.family);
    expect(families.size).toBeGreaterThan(4);
    for (const members of families.values()) expect(new Set(members.map((e) => e.level)).size).toBe(members.length);
  });
});

describe("flexibility and methods", () => {
  const more = (name: string) =>
    name === "Estirar pecho" ? exerciseSchema.parse({ name, muscleGroup: "chest", kind: "stretch", measure: "seconds" })
    : name === "Gato-camello" ? exerciseSchema.parse({ name, muscleGroup: "back", kind: "mobility" })
    : name === "Sentadilla" ? exerciseSchema.parse({ name, muscleGroup: "quads", patterns: ["squat", "axial_load"] })
    : catalog(name);
  const entry = (exercise: string, extra: object = {}) => ({ exercise, sets: 3, repMin: 8, repMax: 10, ...extra });
  const of = (exercises: object[], weekday: Day["weekday"] = "mon"): Day => ({ name: `D${weekday}`, weekday, exercises: exercises as Day["exercises"] });
  const review = (days: Day[], context: RoutineContext = {}) => routineWarnings({ days, progression: "x" }, more, context).join("\n");

  it("a day of only stretches is free and is not strength", () => {
    const week = (["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const).map((d) => of([entry("Estirar pecho")], d));
    expect(review(week)).not.toMatch(/día sin entreno exigente|Sin trabajo de|días disponibles/);
  });
  it("wants long stretches after the strength work, not before", () => {
    const stretch = entry("Estirar pecho", { sets: 2, repMin: 30, repMax: 30 });
    expect(review([of([stretch, entry("Press")])])).toMatch(/estiramientos.*al final/i);
    expect(review([of([entry("Press"), stretch])])).not.toMatch(/al final/);
    expect(review([of([{ ...stretch, sets: 1 }, entry("Press")])])).not.toMatch(/al final/);
  });
  it("asks for three days when the goal is flexibility, and for mobility in martial arts", () => {
    expect(review([of([entry("Estirar pecho")])], { goal: "flexibility" })).toMatch(/al menos 3 días/);
    expect(review([of([entry("Press")])], { goal: "martial_arts" })).toMatch(/movilidad/);
    expect(review([of([entry("Gato-camello"), entry("Press")])], { goal: "martial_arts" })).not.toMatch(/movilidad/);
  });
  it("keeps the hard methods away from beginners and from heavy or explosive lifts", () => {
    const drop = [of([entry("Press", { method: "drop_set" })])];
    expect(review(drop, { experience: "beginner" })).toMatch(/principiante.*Press/);
    expect(review(drop, { experience: "advanced" })).not.toMatch(/principiante|técnica/);
    expect(review([of([entry("Sentadilla", { method: "rest_pause" })])], { experience: "advanced" })).toMatch(/técnica.*Sentadilla/);
  });
  it("sees reps that do not come out at a percentage", () => {
    expect(review([of([entry("Press", { loadPct: 85 })])])).toMatch(/85 %.*Press/);
    expect(review([of([entry("Press", { loadPct: 70 })])])).not.toMatch(/70 %/);
  });
});

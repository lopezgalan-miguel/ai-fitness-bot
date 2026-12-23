import { describe, expect, it } from "vitest";
import { BASE_EXERCISES } from "../../src/domain/base-exercises.ts";
import {
  exerciseKey, exerciseSchema, missingMaterial, MUSCLE_GROUPS,
  type Equipment, type Exercise, type Material, type MovementPattern,
} from "../../src/domain/training.ts";

const named = (pattern: RegExp) => BASE_EXERCISES.filter((e) => pattern.test(exerciseKey(e.name)));
const names = (list: readonly Exercise[]) => list.map((e) => e.name);

describe("the base catalog", () => {
  it("is valid, and no name or alias is repeated", () => {
    for (const exercise of BASE_EXERCISES) expect(exerciseSchema.safeParse(exercise).success, exercise.name).toBe(true);
    const keys = BASE_EXERCISES.flatMap((e) => [e.name, ...e.aliases]).map(exerciseKey);
    expect(keys.filter((key, i) => keys.indexOf(key) !== i)).toEqual([]);
  });

  it("has the levels of each family without gaps", () => {
    const families = Map.groupBy(BASE_EXERCISES.filter((e) => e.family !== undefined), (e) => e.family);
    for (const [family, list] of families) {
      expect(list.map((e) => e.level).sort((a, b) => a! - b!), family).toEqual(list.map((_, i) => i + 1));
    }
  });

  it("asks for the weight of a weighted bodyweight exercise", () => {
    expect(names(named(/lastrad|con peso$/).filter((e) => missingMaterial(e, ["pull_up_bar", "parallel_bars"]).length === 0))).toEqual([]);
  });

  // The patterns are what rules an exercise out with an injury: a missing one is a risk.
  it.each<[RegExp, MovementPattern]>([
    [/\bsaltos?\b|comba|skipping|burpee/, "impact"],
    [/^sentadilla/, "squat"],
    [/^zancada|^sentadilla bulgara|^subida a un/, "lunge"],
    [/^peso muerto|^buenos dias|^hip thrust|^puente de gluteos|swing/, "hip_hinge"],
    [/^press (militar|de hombros|arnold)|^push press|por encima de la cabeza|^snatch|^arrancada/, "overhead"],
    [/^press (banca|inclinado|declinado|en el suelo)|^flexiones(?! en (pica|pino))|^fondos/, "horizontal_push"],
    [/^remo/, "horizontal_pull"],
    [/^(dominadas|jalon)/, "vertical_pull"],
    [/^(crunch|encogimiento abdominal|sit-up)/, "spinal_flexion"],
    [/\bgiro\b|^rotacion de tronco|lenador/, "spinal_rotation"],
  ])("tags every exercise named %s", (name, pattern) => {
    expect(named(name).length).toBeGreaterThan(0);
    expect(names(named(name).filter((e) => !e.patterns.includes(pattern)))).toEqual([]);
  });

  it.each<[RegExp, Equipment]>([
    [/con mancuernas?\b/, "dumbbell"],
    [/con barra\b(?! hexagonal)/, "barbell"],
    [/en polea\b/, "cable"],
    [/con goma\b/, "band"],
    [/con kettlebell/, "kettlebell"],
    [/en maquina\b|en multipower\b/, "machine"],
    [/trineo|anillas|fitball|balon medicinal|disco|salto al cajon|battle ropes|barra hexagonal/, "other"],
  ])("the material of %s is the one its name says", (name, equipment) => {
    expect(named(name).length).toBeGreaterThan(0);
    expect(names(named(name).filter((e) => e.equipment !== equipment))).toEqual([]);
  });

  it.each<[string, Material[]]>([
    ["only the body", []],
    ["dumbbells", ["dumbbell"]],
    ["kettlebell", ["kettlebell"]],
    ["bands", ["band"]],
    ["a barbell", ["barbell"]],
    ["dumbbells and a bench", ["dumbbell", "bench"]],
  ])("gives at least two choices for each large group with %s", (_, material) => {
    const doable = BASE_EXERCISES.filter((e) => missingMaterial(e, material).length === 0);
    for (const group of MUSCLE_GROUPS) {
      // Without any load, arms and forearms only work along with push and pull.
      if (material.length === 0 && (group === "biceps" || group === "forearms")) continue;
      expect(doable.filter((e) => e.muscleGroup === group && e.kind === undefined).length, group).toBeGreaterThanOrEqual(2);
    }
    if (material.length === 0) return;
    // And the material itself is worth having.
    expect(doable.filter((e) => e.equipment === material[0]).length).toBeGreaterThanOrEqual(12);
  });
});

describe("flexibility in the base catalog", () => {
  const flexible = BASE_EXERCISES.filter((e) => e.kind !== undefined);
  it("covers the large joints without material, and no strength exercise is among them", () => {
    const free = flexible.filter((e) => missingMaterial(e, []).length === 0);
    for (const kind of ["mobility", "stretch"] as const) expect(free.filter((e) => e.kind === kind).length).toBeGreaterThanOrEqual(12);
    for (const group of ["chest", "back", "shoulders", "glutes", "quads", "hamstrings", "calves", "adductors", "neck"] as const) {
      expect(free.some((e) => e.kind === "stretch" && e.muscleGroup === group), group).toBe(true);
    }
    expect(names(BASE_EXERCISES.filter((e) => /^estiramiento/i.test(e.name) && e.kind !== "stretch"))).toEqual([]);
    expect(names(flexible.filter((e) => e.kind === "stretch" && e.measure !== "seconds"))).toEqual([]);
  });
});

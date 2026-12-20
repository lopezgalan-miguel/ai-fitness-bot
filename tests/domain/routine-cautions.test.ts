import { describe, expect, it } from "vitest";
import {
  CAUTION_MAX_LENGTH,
  cautionLines,
  knownConcerns,
  routinePlanSchema,
  withCautions,
  type RoutinePlan,
} from "../../src/domain/training.ts";

/** A fictitious routine: upper body on Monday, legs on Thursday and boxing on Saturday. */
const plan = (): RoutinePlan => ({
  days: [
    {
      name: "Torso",
      weekday: "mon",
      exercises: [
        { exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 },
        { exercise: "Remo con barra", sets: 3, repMin: 8, repMax: 10 },
      ],
    },
    { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }] },
    { name: "Saco", weekday: "sat", exercises: [], activity: { type: "Boxeo", durationMin: 60, intensity: "moderate" } },
  ],
  progression: "Doble progresión.",
});

describe("caution of a routine exercise", () => {
  it("is optional, up to the maximum length, in an exercise and in a day's activity", () => {
    const routine = plan();
    routine.days[0]!.exercises[0]!.caution = "Rango de movimiento sin dolor";
    routine.days[2]!.activity!.caution = "Sin golpear con el brazo derecho";
    expect(routinePlanSchema.safeParse(routine).success).toBe(true);
    routine.days[0]!.exercises[0]!.caution = "x".repeat(CAUTION_MAX_LENGTH + 1);
    expect(routinePlanSchema.safeParse(routine).success).toBe(false);
    expect(CAUTION_MAX_LENGTH).toBe(200);
  });
});

describe("knownConcerns", () => {
  it("keeps the concerns about a day and an exercise of the routine, with the routine's own names", () => {
    expect(
      knownConcerns(plan(), [
        { day: "torso", exercise: "PRESS BANCA", reason: "Carga moderada", suggestion: "Agarre neutro" },
        { day: "Saco", exercise: "boxeo", reason: "Sin golpeo con el brazo derecho" },
      ]),
    ).toEqual([
      { day: "Torso", exercise: "Press banca", reason: "Carga moderada", suggestion: "Agarre neutro" },
      { day: "Saco", exercise: "Boxeo", reason: "Sin golpeo con el brazo derecho" },
    ]);
  });

  it("drops a concern about a day or an exercise the routine does not have", () => {
    expect(
      knownConcerns(plan(), [
        { day: "Brazos", exercise: "Press banca", reason: "x" },
        { day: "Pierna", exercise: "Press militar", reason: "y" },
        { day: "Pierna", exercise: "Sentadilla", reason: "Profundidad sin dolor" },
      ]),
    ).toEqual([{ day: "Pierna", exercise: "Sentadilla", reason: "Profundidad sin dolor" }]);
  });
});

describe("withCautions", () => {
  it("writes each concern's reason as the caution of its exercise, joining two on the same one", () => {
    const { plan: marked, cautions } = withCautions(plan(), [
      { day: "Torso", exercise: "Press banca", reason: "Carga moderada" },
      { day: "Torso", exercise: "Press banca", reason: "Sin bloquear los codos" },
      { day: "Saco", exercise: "Boxeo", reason: "Sin golpeo con el brazo derecho" },
    ]);
    expect(marked.days[0]!.exercises[0]!.caution).toBe("Carga moderada; Sin bloquear los codos");
    expect(marked.days[0]!.exercises[1]!.caution).toBeUndefined();
    expect(marked.days[2]!.activity!.caution).toBe("Sin golpeo con el brazo derecho");
    expect(cautions).toEqual([
      { day: "Torso", exercise: "Press banca", note: "Carga moderada; Sin bloquear los codos" },
      { day: "Saco", exercise: "Boxeo", note: "Sin golpeo con el brazo derecho" },
    ]);
    expect(routinePlanSchema.safeParse(marked).success).toBe(true);
  });

  it("cuts a long reason to the maximum length", () => {
    const { cautions } = withCautions(plan(), [{ day: "Pierna", exercise: "Sentadilla", reason: "a".repeat(300) }]);
    expect(cautions[0]!.note).toHaveLength(CAUTION_MAX_LENGTH);
    expect(cautions[0]!.note.endsWith("…")).toBe(true);
  });

  it("leaves the original plan untouched", () => {
    const original = plan();
    withCautions(original, [{ day: "Pierna", exercise: "Sentadilla", reason: "x" }]);
    expect(original.days[1]!.exercises[0]!.caution).toBeUndefined();
  });
});

describe("cautionLines", () => {
  it("lists the exercises with a caution, with their asterisk and note", () => {
    const { plan: marked } = withCautions(plan(), [
      { day: "Torso", exercise: "Press banca", reason: "Carga moderada" },
      { day: "Saco", exercise: "Boxeo", reason: "Sin golpeo con el brazo derecho" },
    ]);
    expect(cautionLines(marked)).toEqual([
      "Torso: *Press banca. Cuidado: Carga moderada",
      "Saco: *Boxeo. Cuidado: Sin golpeo con el brazo derecho",
    ]);
    expect(cautionLines(plan())).toEqual([]);
  });
});

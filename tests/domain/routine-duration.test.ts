import { describe, expect, it } from "vitest";
import { exerciseSchema, isSmallVariation, routineWeek, variationIssues, type Exercise, type RoutinePlan } from "../../src/domain/training.ts";

const TZ = "Europe/Madrid";

describe("routineWeek", () => {
  it("week 1 is days 0 to 6 since the activation; week 2 starts on day 7", () => {
    const activatedAt = new Date("2026-03-02T10:00:00Z");
    expect(routineWeek(activatedAt, new Date("2026-03-02T18:00:00Z"), TZ)).toBe(1);
    expect(routineWeek(activatedAt, new Date("2026-03-08T21:00:00Z"), TZ)).toBe(1);
    expect(routineWeek(activatedAt, new Date("2026-03-09T08:00:00Z"), TZ)).toBe(2);
    expect(routineWeek(activatedAt, new Date("2026-04-13T08:00:00Z"), TZ)).toBe(7);
  });

  it("counts local calendar days, not UTC ones", () => {
    // 23:30 UTC on 1 March is already 2 March in Madrid: that is day 0.
    const activatedAt = new Date("2026-03-01T23:30:00Z");
    expect(routineWeek(activatedAt, new Date("2026-03-08T22:59:00Z"), TZ)).toBe(1);
    expect(routineWeek(activatedAt, new Date("2026-03-08T23:00:00Z"), TZ)).toBe(2);
  });

  it("is not thrown off by the change to summer time", () => {
    // Madrid moves the clock forward on 29 March 2026.
    expect(routineWeek(new Date("2026-03-23T00:30:00Z"), new Date("2026-03-30T00:30:00Z"), TZ)).toBe(2);
  });

  it("takes a local date as the start, such as the startedOn of a routine, and an ISO instant", () => {
    expect(routineWeek("2026-03-02", new Date("2026-03-15T22:00:00Z"), TZ)).toBe(2);
    expect(routineWeek("2026-03-02", new Date("2026-03-15T23:30:00Z"), TZ)).toBe(3);
    expect(routineWeek("2026-03-01T23:30:00.000Z", new Date("2026-03-08T23:00:00Z"), TZ)).toBe(2);
  });

  it("never goes below week 1", () => {
    expect(routineWeek(new Date("2026-03-10T10:00:00Z"), new Date("2026-03-02T10:00:00Z"), TZ)).toBe(1);
  });
});

const ex = (name: string, aliases: string[] = []): Exercise => exerciseSchema.parse({ name, aliases, muscleGroup: "chest" });
const catalogList = [ex("Press banca", ["press de banca"]), ex("Press inclinado con mancuernas", ["press inclinado"])];
const catalog = (name: string) =>
  catalogList.find((e) => [e.name, ...e.aliases].some((n) => n.toLowerCase() === name.toLowerCase())) ?? null;

function active(): RoutinePlan {
  return {
    days: [
      {
        name: "Torso",
        weekday: "mon",
        exercises: [
          { exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 },
          { exercise: "Dominadas", sets: 3, repMin: 6, repMax: 10 },
          { exercise: "Remo con barra", sets: 3, repMin: 8, repMax: 10 },
        ],
      },
      { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }] },
      { name: "Artes marciales", weekday: "sat", exercises: [], activity: { type: "Judo", durationMin: 90, intensity: "high" } },
    ],
    progression: "Doble progresión.",
  };
}

const swap = (plan: RoutinePlan, day: number, index: number, exercise: string) => {
  plan.days[day]!.exercises[index]!.exercise = exercise;
  return plan;
};

describe("isSmallVariation", () => {
  it("accepts the same routine and free changes to sets, reps, RIR, notes and the progression text", () => {
    const next = active();
    next.days[0]!.exercises[0] = { exercise: "Press banca", sets: 5, repMin: 3, repMax: 5, rir: 1, notes: "Pausa abajo" };
    next.days[1]!.exercises[0]!.sets = 6;
    next.progression = "Sube la carga cada dos semanas.";
    next.notes = "Calienta bien.";
    expect(variationIssues(active(), next, 1)).toEqual([]);
    expect(isSmallVariation(active(), next, 1)).toBe(true);
  });

  it("accepts up to the maximum of swapped exercises per day, in any day, and compares names without accents or case", () => {
    const next = swap(active(), 0, 1, "Jalón al pecho");
    next.days[0]!.exercises[0]!.exercise = "PRESS BANCA";
    swap(next, 1, 0, "Prensa");
    expect(isSmallVariation(active(), next, 1)).toBe(true);
  });

  it("rejects more swaps in a day than the maximum, and says which day", () => {
    const next = swap(swap(active(), 0, 1, "Jalón al pecho"), 0, 2, "Remo con mancuerna");
    expect(isSmallVariation(active(), next, 1)).toBe(false);
    expect(variationIssues(active(), next, 1)).toEqual([expect.stringMatching(/Torso.*2 ejercicios.*1/)]);
    expect(isSmallVariation(active(), next, 2)).toBe(true);
    expect(isSmallVariation(active(), swap(active(), 0, 1, "Jalón al pecho"), 0)).toBe(false);
  });

  it("counts an added or a removed exercise as a change too", () => {
    const added = active();
    added.days[0]!.exercises.push({ exercise: "Face pull", sets: 3, repMin: 12, repMax: 15 });
    expect(isSmallVariation(active(), added, 1)).toBe(true);
    added.days[0]!.exercises.push({ exercise: "Curl", sets: 3, repMin: 10, repMax: 12 });
    expect(isSmallVariation(active(), added, 1)).toBe(false);
    const removed = active();
    removed.days[0]!.exercises.splice(1, 2);
    expect(isSmallVariation(active(), removed, 1)).toBe(false);
  });

  it("with a catalog, an alias is the same exercise", () => {
    const next = swap(active(), 0, 0, "press de banca");
    swap(next, 0, 1, "Jalón al pecho");
    expect(isSmallVariation(active(), next, 1)).toBe(false);
    expect(isSmallVariation(active(), next, 1, catalog)).toBe(true);
  });

  it("rejects different days: another number, name, order or weekday", () => {
    const fewer = active();
    fewer.days.pop();
    expect(variationIssues(active(), fewer, 1)).toEqual([expect.stringMatching(/mismos días/)]);
    const renamed = active();
    renamed.days[1]!.name = "Piernas";
    expect(isSmallVariation(active(), renamed, 1)).toBe(false);
    const reordered = active();
    reordered.days.reverse();
    expect(isSmallVariation(active(), reordered, 1)).toBe(false);
    const moved = active();
    moved.days[1]!.weekday = "fri";
    expect(variationIssues(active(), moved, 1)).toEqual([expect.stringMatching(/Pierna.*día de la semana/)]);
    const accents = active();
    accents.days[0]!.name = "TORSO";
    expect(isSmallVariation(active(), accents, 1)).toBe(true);
  });

  it("rejects a day that changes its kind or its activity; the activity's duration and intensity may change", () => {
    const boxing = active();
    boxing.days[2]!.activity = { type: "Boxeo", durationMin: 90, intensity: "high" };
    expect(variationIssues(active(), boxing, 1)).toEqual([expect.stringMatching(/Artes marciales.*actividad/)]);
    const strength = active();
    strength.days[2] = { name: "Artes marciales", weekday: "sat", exercises: [{ exercise: "Sentadilla", sets: 3, repMin: 5, repMax: 8 }] };
    expect(isSmallVariation(active(), strength, 1)).toBe(false);
    const shorter = active();
    shorter.days[2]!.activity = { type: "judo", durationMin: 60, intensity: "moderate" };
    expect(isSmallVariation(active(), shorter, 1)).toBe(true);
  });

  it("rejects a routine in rotation with other sessions per week", () => {
    const rotation = (sessionsPerWeek: number): RoutinePlan => ({
      days: [
        { name: "A", exercises: [{ exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 }] },
        { name: "B", exercises: [{ exercise: "Sentadilla", sets: 3, repMin: 6, repMax: 8 }] },
      ],
      progression: "x",
      sessionsPerWeek,
    });
    expect(isSmallVariation(rotation(3), rotation(3), 1)).toBe(true);
    expect(variationIssues(rotation(3), rotation(4), 1)).toEqual([expect.stringMatching(/sesiones por semana/)]);
  });
});

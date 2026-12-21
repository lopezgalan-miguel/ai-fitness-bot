import { beforeEach, describe, expect, it } from "vitest";
import type { RoutinePlan } from "../../../domain/training.ts";
import { openDatabase } from "../../../storage/db.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { WorkoutsRepo } from "../../../storage/repos/workouts-repo.ts";
import { todayWorkout } from "../today.ts";

const USER_ID = 111111111;
/** Thursday 15 January 2026, midday in Madrid. */
const THURSDAY = new Date("2026-01-15T12:00:00Z");

let plans: PlansRepo;
let workouts: WorkoutsRepo;

const activate = (plan: RoutinePlan) =>
  plans.activate(plans.saveDraft("training", { plan, phase: "Fuerza", generic: false, weeklySets: {}, lowVolume: [] }, "x").id);

/** A fictitious routine by days of the week: legs on Thursday, martial arts on Saturday. */
const byWeekday: RoutinePlan = {
  days: [
    { name: "Torso", weekday: "mon", exercises: [{ exercise: "Press banca", sets: 4, repMin: 6, repMax: 8, rir: 2 }] },
    {
      name: "Pierna",
      weekday: "thu",
      exercises: [
        { exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8, rir: 2 },
        { exercise: "Peso muerto rumano", sets: 3, repMin: 10, repMax: 10, notes: "Sin redondear la espalda" },
      ],
    },
    { name: "Artes marciales", weekday: "sat", exercises: [], activity: { type: "Kárate", durationMin: 90, intensity: "high" } },
  ],
  progression: "Doble progresión.",
};

/** A fictitious routine in rotation: no weekdays. */
const rotation: RoutinePlan = {
  days: [
    { name: "Día A", exercises: [{ exercise: "Press banca", sets: 3, repMin: 8, repMax: 12 }] },
    { name: "Día B", exercises: [{ exercise: "Sentadilla", sets: 3, repMin: 8, repMax: 12 }] },
    { name: "Día C", exercises: [], activity: { type: "Judo", durationMin: 60, intensity: "high" } },
  ],
  progression: "Doble progresión.",
  sessionsPerWeek: 3,
};

const deps = (now: Date) => ({ plans, workouts, timezone: "Europe/Madrid", now });

beforeEach(() => {
  const db = openDatabase(":memory:");
  plans = new PlansRepo(db, USER_ID);
  workouts = new WorkoutsRepo(db, USER_ID);
});

describe("todayWorkout", () => {
  it("shows today's day of a routine by weekdays, with sets, rep range, RIR and notes, in plain text", () => {
    activate(byWeekday);
    const text = todayWorkout(deps(THURSDAY));
    expect(text).toContain("Hoy, jueves, toca Pierna:");
    expect(text).toContain("- Sentadilla: 4 × 5–8 repeticiones, RIR 2");
    expect(text).toContain("- Peso muerto rumano: 3 × 10 repeticiones (Sin redondear la espalda)");
    expect(text).not.toContain("Press banca");
    expect(text).not.toMatch(/[*_`]/);
  });

  it("marks an exercise with a caution of the physio with an asterisk and its note, and recommends a professional", () => {
    const cautious = structuredClone(byWeekday);
    cautious.days[1]!.exercises[0]!.caution = "Profundidad sin dolor";
    activate(cautious);
    const text = todayWorkout(deps(THURSDAY));
    expect(text).toContain("- *Sentadilla: 4 × 5–8 repeticiones, RIR 2. Cuidado: Profundidad sin dolor");
    expect(text).toContain("- Peso muerto rumano: 3 × 10 repeticiones (Sin redondear la espalda)");
    expect(text).toMatch(/\* El fisioterapeuta.*profesional sanitario/);
  });

  it("marks an activity with a caution too", () => {
    const cautious = structuredClone(byWeekday);
    cautious.days[2]!.activity!.caution = "Sin golpeo con el brazo derecho";
    activate(cautious);
    expect(todayWorkout(deps(new Date("2026-01-17T09:00:00Z")))).toContain(
      "- *Kárate: 90 min, intensidad alta. Cuidado: Sin golpeo con el brazo derecho",
    );
  });

  it("uses the local weekday, not the UTC one", () => {
    activate(byWeekday);
    // 00:30 on Friday in Madrid is still Thursday in UTC: Friday is a rest day.
    expect(todayWorkout(deps(new Date("2026-01-15T23:30:00Z")))).toMatch(/^Hoy, viernes, es día de descanso/);
  });

  it("shows an activity day with its duration and intensity", () => {
    activate(byWeekday);
    const text = todayWorkout(deps(new Date("2026-01-17T09:00:00Z")));
    expect(text).toContain("Hoy, sábado, toca Artes marciales:");
    expect(text).toContain("- Kárate: 90 min, intensidad alta");
  });

  it("says when today is a rest day and which session comes next", () => {
    activate(byWeekday);
    expect(todayWorkout(deps(new Date("2026-01-16T12:00:00Z")))).toBe(
      "Hoy, viernes, es día de descanso en tu rutina. La próxima sesión es el sábado: Artes marciales.",
    );
  });

  it("follows the rotation after the last session logged", () => {
    activate(rotation);
    expect(todayWorkout(deps(THURSDAY))).toContain("Hoy toca Día A");
    workouts.logSession({ date: "2026-01-14", routineDay: "Día A", sets: [] });
    const text = todayWorkout(deps(THURSDAY));
    expect(text).toContain("Hoy toca Día B");
    expect(text).toContain("- Sentadilla: 3 × 8–12 repeticiones");
  });

  it("counts the activities in the rotation, and a log without a routine day does not move it", () => {
    activate(rotation);
    workouts.logSession({ date: "2026-01-12", routineDay: "Día B", sets: [] }, new Date("2026-01-12T18:00:00Z"));
    workouts.logActivity({ date: "2026-01-13", type: "Judo", durationMin: 60, intensity: "high", routineDay: "Día C" }, new Date("2026-01-13T18:00:00Z"));
    workouts.logSession({ date: "2026-01-14", sets: [] }, new Date("2026-01-14T18:00:00Z"));
    workouts.logActivity({ date: "2026-01-14", type: "Carrera", durationMin: 30, intensity: "low" }, new Date("2026-01-14T19:00:00Z"));
    // After Día C comes Día A again.
    expect(todayWorkout(deps(THURSDAY))).toContain("Hoy toca Día A, el siguiente día de tu rutina:");
  });

  it("says there is no active routine and suggests asking for one", () => {
    expect(todayWorkout(deps(THURSDAY))).toMatch(/no tienes una rutina activa.*pídeme/is);
  });
});

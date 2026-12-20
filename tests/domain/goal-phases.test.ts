import { describe, expect, it } from "vitest";
import { goalPhasesSchema } from "../../src/domain/goal-phases.ts";

const valid = {
  finalGoal: "Bajar al 15 % de grasa y después ganar músculo",
  phases: [
    { name: "Definición", focus: "Perder grasa conservando fuerza", approxWeeks: 12 },
    { name: "Volumen limpio", focus: "Ganar músculo con superávit ligero" },
  ],
  activePhase: 0,
};

describe("goalPhasesSchema", () => {
  it("accepts a final goal with phases and an active one", () => {
    expect(goalPhasesSchema.safeParse(valid).success).toBe(true);
  });

  it("defaults the active phase to the first", () => {
    const { activePhase: _omit, ...withoutActive } = valid;
    expect(goalPhasesSchema.parse(withoutActive).activePhase).toBe(0);
  });

  it.each([
    ["no phases", { ...valid, phases: [] }],
    ["more than six phases", { ...valid, phases: Array(7).fill(valid.phases[0]) }],
    ["an active phase out of range", { ...valid, activePhase: 2 }],
    ["an empty final goal", { ...valid, finalGoal: " " }],
    ["a phase of 0 weeks", { ...valid, phases: [{ name: "x", focus: "y", approxWeeks: 0 }] }],
  ])("rejects %s", (_label, value) => {
    expect(goalPhasesSchema.safeParse(value).success).toBe(false);
  });
});

describe("phase energy type", () => {
  it("accepts deficit, maintenance and surplus, and phases saved before it existed", async () => {
    const { goalPhasesSchema, newGoalPhasesSchema } = await import("../../src/domain/goal-phases.ts");
    const phase = { name: "Definición", focus: "Perder grasa" };
    expect(goalPhasesSchema.safeParse({ finalGoal: "x", phases: [phase] }).success).toBe(true);
    expect(newGoalPhasesSchema.safeParse({ finalGoal: "x", phases: [phase] }).success).toBe(false);
    expect(newGoalPhasesSchema.safeParse({ finalGoal: "x", phases: [{ ...phase, energy: "deficit" }] }).success).toBe(true);
    expect(newGoalPhasesSchema.safeParse({ finalGoal: "x", phases: [{ ...phase, energy: "bulk" }] }).success).toBe(false);
  });
});

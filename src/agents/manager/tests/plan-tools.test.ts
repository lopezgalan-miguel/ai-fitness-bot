import { APICallError } from "ai";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { activatePlan, askDietitian, type PlanToolDeps } from "../tools/plans.ts";

const USER_ID = 111111111;
const turn1 = new Date("2026-01-15T10:00:00Z");
const turn2 = new Date("2026-01-15T10:05:00Z");
let lines: string[];
let deps: Omit<PlanToolDeps, "turnStartedAt">;
let requests: string[];
let options: unknown[];

beforeEach(() => {
  lines = [];
  requests = [];
  options = [];
  const db = openDatabase(":memory:");
  deps = {
    plans: new PlansRepo(db, USER_ID),
    injuries: new InjuriesRepo(db, USER_ID),
    exercises: new ExercisesRepo(db, USER_ID),
    dietitian: {
      ask: async (request, opts) => {
        requests.push(request);
        options.push(opts);
        return { reply: "Borrador listo.", draftPlanId: 7 };
      },
    },
    logger: createLogger("info", (l) => lines.push(l)),
  };
});

describe("ask_dietitian", () => {
  it("passes the request to the dietitian and returns its structured answer", async () => {
    const result = await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: "Dieta de la fase activa" });
    expect(requests).toEqual(["Dieta de la fase activa"]);
    expect(result).toEqual({ ok: true, reply: "Borrador listo.", draftPlanId: 7 });
  });

  it("turns a failure of the dietitian into an error the manager can explain", async () => {
    deps.dietitian = { ask: async () => Promise.reject(new Error("boom")) };
    expect(await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/dietista no ha podido/),
    });
    deps.dietitian = {
      ask: async () =>
        Promise.reject(new APICallError({ message: "credit balance is too low", url: "u", requestBodyValues: {}, statusCode: 400 })),
    };
    expect(await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/crédito/),
    });
  });

  it("passes on whether the user accepted a generic diet", async () => {
    await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: "Dieta", generic: true });
    await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: "¿Proteína del pollo?" });
    expect(options).toEqual([{ generic: true }, { generic: false }]);
  });

  it("rejects an empty request", async () => {
    expect(await askDietitian({ ...deps, turnStartedAt: turn1 }, { request: " " })).toMatchObject({ ok: false });
    expect(requests).toEqual([]);
  });
});

describe("activate_plan", () => {
  it("refuses a draft made in this same turn: the user has not seen it", () => {
    const { id } = deps.plans.saveDraft("diet", {}, "x", turn1);
    expect(activatePlan({ ...deps, turnStartedAt: turn1 }, { planId: id })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/confirme/),
    });
    expect(deps.plans.get(id)?.status).toBe("draft");
  });

  it("activates a draft from an earlier turn and archives the previous plan", () => {
    const first = deps.plans.saveDraft("diet", {}, "x", new Date("2026-01-14T10:00:00Z"));
    deps.plans.activate(first.id);
    const { id } = deps.plans.saveDraft("diet", {}, "y", turn1);
    expect(activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: id })).toMatchObject({ ok: true, plan: { id, version: 2 } });
    expect(deps.plans.getActive("diet")?.id).toBe(id);
    expect(deps.plans.get(first.id)?.status).toBe("archived");
  });

  it("only activates the latest draft, never an older one or an unknown id", () => {
    const old = deps.plans.saveDraft("diet", {}, "x", turn1);
    deps.plans.saveDraft("diet", {}, "y", turn1);
    expect(activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: old.id })).toMatchObject({ ok: false });
    expect(activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: 999 })).toMatchObject({ ok: false });
  });

  it("cannot bring back a draft that was superseded by the plan the user activated", () => {
    const v1 = deps.plans.saveDraft("diet", {}, "x", turn1);
    const v2 = deps.plans.saveDraft("diet", {}, "y", turn1);
    expect(activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: v2.id })).toMatchObject({ ok: true });
    expect(activatePlan({ ...deps, turnStartedAt: new Date("2026-01-15T11:00:00Z") }, { planId: v1.id })).toMatchObject({ ok: false });
    expect(deps.plans.getActive("diet")?.id).toBe(v2.id);
  });

  it("logs every call", () => {
    activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: 999 });
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ msg: "tool_called", tool: "activate_plan", ok: false }));
  });
});

describe("activate_plan of a routine", () => {
  /** A fictitious stored routine, as the trainer's save_plan stores it. */
  const routine = {
    plan: {
      days: [{ name: "Torso", weekday: "mon", exercises: [{ exercise: "Press militar", sets: 3, repMin: 8, repMax: 10 }] }],
      progression: "Doble progresión.",
    },
    phase: "Fuerza",
    generic: false,
    weeklySets: { shoulders: 3 },
    lowVolume: [],
  };

  beforeEach(() => {
    deps.exercises.upsertSeed([
      { name: "Press militar", aliases: [], muscleGroup: "shoulders", secondaryGroups: ["triceps"], patterns: ["overhead", "axial_load"] },
    ]);
  });

  it("refuses a routine that clashes with an injury recorded after the draft, and says why", () => {
    const { id } = deps.plans.saveDraft("training", routine, "Primera rutina", turn1);
    deps.injuries.record(
      { zone: "Hombro derecho", description: "Dolor al levantar el brazo", diagnosed: false, restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: [] } },
      new Date("2026-01-15T10:01:00Z"),
    );
    const result = activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: id });
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Torso.*Press militar.*Hombro derecho.*brazos por encima de la cabeza/s) });
    expect(deps.plans.getActive("training")).toBeNull();
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ tool: "activate_plan", ok: false, reason: "injuries" }));
  });

  it("activates a routine that respects the active injuries", () => {
    const { id } = deps.plans.saveDraft("training", routine, "Primera rutina", turn1);
    const resolved = deps.injuries.record(
      { zone: "Hombro derecho", description: "Ya curada", diagnosed: false, restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: [] } },
      turn1,
    );
    deps.injuries.resolve(resolved, "2026-01-15", turn1);
    deps.injuries.record(
      { zone: "Rodilla", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: ["squat"], avoidMuscleGroups: [] } },
      turn1,
    );
    expect(activatePlan({ ...deps, turnStartedAt: turn2 }, { planId: id })).toMatchObject({ ok: true, plan: { id, type: "training" } });
  });
});

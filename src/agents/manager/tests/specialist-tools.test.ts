import { APICallError } from "ai";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { confirmInjuryRestrictions, type InjuryToolDeps } from "../tools/injuries.ts";
import { askPhysio, askTrainer, specialistTools, type SpecialistToolDeps } from "../tools/specialists.ts";

const USER_ID = 111111111;
const turn1 = new Date("2026-01-15T10:00:00Z");
const turn2 = new Date("2026-01-15T10:05:00Z");
const creditError = () =>
  new APICallError({ message: "credit balance is too low", url: "u", requestBodyValues: {}, statusCode: 400 });

let lines: string[];
let requests: { request: string; options?: unknown }[];
let deps: Omit<SpecialistToolDeps, "turnStartedAt">;

const ROUTINE = {
  plan: {
    days: [{ name: "Torso", weekday: "mon", exercises: [{ exercise: "Press banca", sets: 3, repMin: 6, repMax: 8 }] }],
    progression: "Doble progresión.",
  },
  phase: "Fuerza",
  generic: false,
  weeklySets: {},
  lowVolume: [],
};
const SHOULDER = {
  zone: "Hombro derecho",
  description: "Molestia al empujar",
  diagnosed: false,
  restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [] },
};

beforeEach(() => {
  lines = [];
  requests = [];
  const db = openDatabase(":memory:");
  deps = {
    plans: new PlansRepo(db, USER_ID),
    injuries: new InjuriesRepo(db, USER_ID),
    now: () => turn1,
    trainer: {
      ask: async (request, options) => {
        requests.push({ request, options });
        return { reply: "Rutina lista.", draftPlanId: 3, injuryRelated: false };
      },
    },
    physio: {
      ask: async (request) => {
        requests.push({ request });
        return { reply: "Registrada. Consulta a un profesional.", injuryIds: [1] };
      },
      review: async () => ({ concerns: [], tokens: { input: 0, output: 0 } }),
    },
    logger: createLogger("info", (l) => lines.push(l)),
  };
});

describe("ask_trainer", () => {
  it("passes the request and whether the routine may be generic, and returns the structured answer", async () => {
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Rutina de la fase activa", generic: true })).toEqual({
      ok: true,
      reply: "Rutina lista.",
      draftPlanId: 3,
      injuryRelated: false,
      review: null,
    });
    await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Press banca 4x8 con 80" });
    expect(requests).toEqual([
      { request: "Rutina de la fase activa", options: { generic: true } },
      { request: "Press banca 4x8 con 80", options: { generic: false } },
    ]);
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ msg: "tool_called", tool: "ask_trainer", ok: true }));
  });

  it("rejects an empty request", async () => {
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "  " })).toMatchObject({ ok: false, error: expect.stringMatching(/entrenador/) });
    expect(requests).toEqual([]);
  });

  it("turns a failure into an error the manager can explain, and names an exhausted credit", async () => {
    deps.trainer = { ask: async () => Promise.reject(new Error("boom")) };
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/entrenador no ha podido/),
    });
    deps.trainer = { ask: async () => Promise.reject(creditError()) };
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/crédito.*entrenador/),
    });
  });
});

describe("ask_trainer with the physio's review", () => {
  const draftingTrainer = (): SpecialistToolDeps["trainer"] => ({
    ask: async (request) => {
      requests.push({ request });
      const { id } = deps.plans.saveDraft("training", ROUTINE, "Rutina", turn1);
      return { reply: `Borrador ${id}.`, draftPlanId: id, injuryRelated: false };
    },
  });

  it("with an active injury, the physio reviews the draft and the answer carries the review and is about an injury", async () => {
    deps.injuries.record(SHOULDER, turn1);
    deps.trainer = draftingTrainer();
    let reviews = 0;
    deps.physio = {
      ...deps.physio,
      review: async () => {
        reviews += 1;
        return { concerns: [], tokens: { input: 10, output: 2 } };
      },
    };
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Rutina" })).toEqual({
      ok: true,
      reply: "Borrador 1.",
      draftPlanId: 1,
      injuryRelated: true,
      review: { rounds: 1, cautions: [] },
    });
    expect(reviews).toBe(1);
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(
      expect.objectContaining({ msg: "tool_called", tool: "ask_trainer", ok: true, draft: true, reviewRounds: 1 }),
    );
  });

  it("returns the cautions left after the review", async () => {
    deps.injuries.record(SHOULDER, turn1);
    deps.trainer = draftingTrainer();
    deps.physio = {
      ...deps.physio,
      review: async () => ({ concerns: [{ day: "Torso", exercise: "Press banca", reason: "Carga moderada" }], tokens: { input: 0, output: 0 } }),
    };
    const result = await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Rutina" });
    expect(result).toMatchObject({
      ok: true,
      review: { rounds: 3, cautions: [{ day: "Torso", exercise: "Press banca", note: "Carga moderada" }] },
    });
  });

  it("when the review cannot be completed, says so, leaves nothing pending and is about an injury", async () => {
    deps.injuries.record(SHOULDER, turn1);
    deps.trainer = draftingTrainer();
    deps.physio = { ...deps.physio, review: async () => Promise.reject(new Error("provider down")) };
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Rutina" })).toEqual({
      ok: false,
      error: expect.stringMatching(/no se pudo completar la revisión del fisioterapeuta.*no hay ningún borrador/is),
      injuryRelated: true,
    });
    expect(deps.plans.listDrafts("training")).toEqual([]);
  });

  it("names an exhausted credit when the review failed for it", async () => {
    deps.injuries.record(SHOULDER, turn1);
    deps.trainer = draftingTrainer();
    deps.physio = { ...deps.physio, review: async () => Promise.reject(creditError()) };
    expect(await askTrainer({ ...deps, turnStartedAt: turn1 }, { request: "Rutina" })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/crédito/),
      injuryRelated: true,
    });
  });
});

describe("ask_physio", () => {
  it("tells the manager not to call it again only to pass on answers that change nothing", () => {
    const { description } = specialistTools({ ...deps, turnStartedAt: turn1 }).ask_physio;
    expect(description).toMatch(/no lo llames/i);
    expect(description).toMatch(/señal de alarma/);
  });

  it("passes the request and returns the answer with the injuries it recorded", async () => {
    expect(await askPhysio({ ...deps, turnStartedAt: turn1 }, { request: "Me duele el hombro al empujar" })).toEqual({
      ok: true,
      reply: "Registrada. Consulta a un profesional.",
      injuryIds: [1],
    });
    expect(requests).toEqual([{ request: "Me duele el hombro al empujar" }]);
  });

  it("rejects an empty request and explains failures", async () => {
    expect(await askPhysio({ ...deps, turnStartedAt: turn1 }, { request: "" })).toMatchObject({ ok: false, error: expect.stringMatching(/fisioterapeuta/) });
    deps.physio = { ...deps.physio, ask: async () => Promise.reject(new Error("boom")) };
    expect(await askPhysio({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/fisioterapeuta no ha podido/),
    });
    deps.physio = { ...deps.physio, ask: async () => Promise.reject(creditError()) };
    expect(await askPhysio({ ...deps, turnStartedAt: turn1 }, { request: "x" })).toEqual({
      ok: false,
      error: expect.stringMatching(/crédito.*fisioterapeuta/),
    });
  });
});

describe("confirm_injury_restrictions", () => {
  let injuryDeps: Omit<InjuryToolDeps, "turnStartedAt">;
  const shoulder = {
    zone: "Hombro derecho",
    description: "Molestia al empujar",
    diagnosed: false,
    restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [] },
  };

  beforeEach(() => {
    injuryDeps = { injuries: new InjuriesRepo(openDatabase(":memory:"), USER_ID), logger: createLogger("info", (l) => lines.push(l)) };
  });

  it("refuses restrictions recorded in this same turn: the user has not seen them", () => {
    const id = injuryDeps.injuries.record(shoulder, turn1);
    expect(confirmInjuryRestrictions({ ...injuryDeps, turnStartedAt: turn1 }, { injuryId: id })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/confirme/),
    });
    expect(injuryDeps.injuries.get(id)?.restrictionsConfirmed).toBe(false);
  });

  it("confirms restrictions recorded in an earlier turn", () => {
    const id = injuryDeps.injuries.record(shoulder, turn1);
    expect(confirmInjuryRestrictions({ ...injuryDeps, turnStartedAt: turn2 }, { injuryId: id })).toMatchObject({
      ok: true,
      injury: { id, restrictionsConfirmed: true },
    });
    expect(injuryDeps.injuries.get(id)?.restrictionsConfirmed).toBe(true);
  });

  it("refuses restrictions changed in this turn, even for an injury recorded earlier", () => {
    const id = injuryDeps.injuries.record(shoulder, turn1);
    injuryDeps.injuries.update(id, { restrictions: { avoidPatterns: ["striking"], avoidMuscleGroups: [] } }, turn2);
    expect(confirmInjuryRestrictions({ ...injuryDeps, turnStartedAt: turn2 }, { injuryId: id })).toMatchObject({ ok: false });
  });

  it("refuses an unknown, resolved or already confirmed injury", () => {
    const resolved = injuryDeps.injuries.record(shoulder, turn1);
    injuryDeps.injuries.resolve(resolved, "2026-01-15", turn1);
    const confirmed = injuryDeps.injuries.record(shoulder, turn1);
    injuryDeps.injuries.confirmRestrictions(confirmed, turn1);
    for (const injuryId of [999, resolved, confirmed]) {
      expect(confirmInjuryRestrictions({ ...injuryDeps, turnStartedAt: turn2 }, { injuryId })).toMatchObject({ ok: false });
    }
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(
      expect.objectContaining({ msg: "tool_called", tool: "confirm_injury_restrictions", ok: false }),
    );
  });
});

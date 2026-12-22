import { beforeEach, describe, expect, it } from "vitest";
import { knownConcerns, type RoutineConcern, type RoutinePlan } from "../../../domain/training.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import type { PhysioReview } from "../../physio/agent.ts";
import type { TrainerAnswer } from "../../trainer/agent.ts";
import type { StoredRoutinePlan } from "../../trainer/tools/index.ts";
import { askTrainerWithReview, MAX_PHYSIO_REVIEWS, RoutineReviewError, type RoutineReviewDeps } from "../routine-review.ts";

const USER_ID = 111111111;
const NOW = new Date("2026-01-15T12:00:00Z");

/** A fictitious routine: upper body on Monday, legs on Thursday. */
const routine = (upper = "Press banca"): RoutinePlan => ({
  days: [
    {
      name: "Torso",
      weekday: "mon",
      exercises: [
        { exercise: upper, sets: 3, repMin: 6, repMax: 8 },
        { exercise: "Remo con barra", sets: 3, repMin: 8, repMax: 10 },
      ],
    },
    { name: "Pierna", weekday: "thu", exercises: [{ exercise: "Sentadilla", sets: 4, repMin: 5, repMax: 8 }] },
  ],
  progression: "Doble progresión.",
});

const stored = (plan: RoutinePlan): StoredRoutinePlan => ({
  plan,
  phase: "Fuerza",
  generic: false,
  weeklySets: {},
  lowVolume: [],
  durationWeeks: 8,
  startedOn: null,
});

const SHOULDER = {
  zone: "Hombro derecho",
  description: "Molestia al empujar",
  diagnosed: false,
  restrictions: { avoidPatterns: ["overhead" as const], avoidMuscleGroups: [] },
};

const benchConcern: RoutineConcern = { day: "Torso", exercise: "Press banca", reason: "Carga moderada por el hombro", suggestion: "Agarre neutro" };
const dipsConcern: RoutineConcern = { day: "Torso", exercise: "Fondos", reason: "Rango sin dolor" };

let plans: PlansRepo;
let injuries: InjuriesRepo;
let lines: string[];
let trainerRequests: string[];
/** What the trainer does on each call: save a draft of this plan, save nothing, or fail. */
let trainerScript: (RoutinePlan | null | Error)[];
/** What the physio answers on each review. */
let physioScript: (RoutineConcern[] | Error)[];
let reviewed: RoutinePlan[];

function deps(): RoutineReviewDeps {
  return {
    plans,
    injuries,
    logger: createLogger("info", (line) => lines.push(line)),
    now: () => NOW,
    trainer: {
      ask: async (request): Promise<TrainerAnswer> => {
        trainerRequests.push(request);
        const step = trainerScript.shift();
        if (step instanceof Error) throw step;
        if (step === undefined || step === null) return { reply: "No he cambiado la rutina.", draftPlanId: null, injuryRelated: false };
        const { id } = plans.saveDraft("training", stored(step), `Rutina ${trainerRequests.length}`, NOW);
        return { reply: `Borrador ${id} guardado.`, draftPlanId: id, injuryRelated: false };
      },
    },
    physio: {
      review: async (plan): Promise<PhysioReview> => {
        reviewed.push(plan);
        const step = physioScript.shift() ?? [];
        if (step instanceof Error) throw step;
        return { concerns: knownConcerns(plan, step), tokens: { input: 300, output: 40 } };
      },
    },
  };
}

const drafts = () => plans.listDrafts("training");
const logOf = () => lines.map((l) => JSON.parse(l)).find((e) => e.msg === "routine_review");

beforeEach(() => {
  const db = openDatabase(":memory:");
  plans = new PlansRepo(db, USER_ID);
  injuries = new InjuriesRepo(db, USER_ID);
  lines = [];
  trainerRequests = [];
  trainerScript = [];
  physioScript = [];
  reviewed = [];
});

describe("routine review between the trainer and the physio, coordinated by code", () => {
  it("without active injuries, the routine goes straight through: no review, no extra calls", async () => {
    trainerScript = [routine()];
    const answer = await askTrainerWithReview(deps(), "Rutina de fuerza", {});
    expect(answer).toEqual({ reply: "Borrador 1 guardado.", draftPlanId: 1, injuryRelated: false, review: null });
    expect(reviewed).toEqual([]);
    expect(trainerRequests).toEqual(["Rutina de fuerza"]);
    expect(logOf()).toBeUndefined();
  });

  it("a resolved injury does not trigger a review", async () => {
    const id = injuries.record(SHOULDER, NOW);
    injuries.resolve(id, "2026-01-10", NOW);
    trainerScript = [routine()];
    expect((await askTrainerWithReview(deps(), "Rutina", {})).review).toBeNull();
  });

  it("without a draft saved, there is nothing to review", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [null];
    expect(await askTrainerWithReview(deps(), "¿Qué trabaja el remo?", {})).toMatchObject({ draftPlanId: null, review: null, injuryRelated: false });
    expect(reviewed).toEqual([]);
  });

  it("with an injury and no concerns: one round, no cautions, and the answer is about an injury", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine()];
    physioScript = [[]];
    const answer = await askTrainerWithReview(deps(), "Rutina", { generic: true });
    expect(answer).toEqual({ reply: "Borrador 1 guardado.", draftPlanId: 1, injuryRelated: true, review: { rounds: 1, cautions: [] } });
    expect(reviewed).toEqual([routine()]);
    expect(drafts().map((d) => d.id)).toEqual([1]);
    expect(logOf()).toMatchObject({ rounds: 1, concerns: [0], outcome: "ok", inputTokens: 300, outputTokens: 40 });
  });

  it("with concerns, the trainer corrects the draft and the physio approves it: two rounds", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine(), routine("Press inclinado con mancuernas")];
    physioScript = [[benchConcern], []];
    const answer = await askTrainerWithReview(deps(), "Rutina", {});
    expect(answer).toEqual({ reply: "Borrador 2 guardado.", draftPlanId: 2, injuryRelated: true, review: { rounds: 2, cautions: [] } });
    // The correction carries the concerns, word for word, and the id of the draft.
    const correction = trainerRequests[1] as string;
    expect(correction).toContain("plan 1");
    expect(correction).toContain("Torso: Press banca: Carga moderada por el hombro. Sugerencia: Agarre neutro");
    expect(correction).toMatch(/save_plan/);
    expect(correction).toMatch(/sin tocar lo demás/);
    // The intermediate draft is archived: only the last one is pending.
    expect(drafts().map((d) => d.id)).toEqual([2]);
    expect(plans.get(1)?.status).toBe("archived");
    expect(logOf()).toMatchObject({ rounds: 2, concerns: [1, 0], outcome: "ok", inputTokens: 600, outputTokens: 80 });
  });

  it("after the third review with concerns, a new version marks those exercises with caution and the others are archived", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine(), routine(), routine()];
    physioScript = [[benchConcern], [benchConcern], [benchConcern, { day: "Pierna", exercise: "Sentadilla", reason: "Barra alta sin dolor" }]];
    const answer = await askTrainerWithReview(deps(), "Rutina", {});
    expect(reviewed).toHaveLength(MAX_PHYSIO_REVIEWS);
    expect(trainerRequests).toHaveLength(3); // the request and two corrections
    expect(answer).toEqual({
      reply: "Borrador 3 guardado.",
      draftPlanId: 4,
      injuryRelated: true,
      review: {
        rounds: 3,
        cautions: [
          { day: "Torso", exercise: "Press banca", note: "Carga moderada por el hombro" },
          { day: "Pierna", exercise: "Sentadilla", note: "Barra alta sin dolor" },
        ],
      },
    });
    const final = plans.get(4);
    expect(final).toMatchObject({ status: "draft", version: 4 });
    const content = final?.content as StoredRoutinePlan;
    expect(content.plan.days[0]?.exercises[0]?.caution).toBe("Carga moderada por el hombro");
    expect(content.plan.days[0]?.exercises[1]?.caution).toBeUndefined();
    expect(content.plan.days[1]?.exercises[0]?.caution).toBe("Barra alta sin dolor");
    // Everything else of the draft is kept as it was.
    expect({ ...content, plan: undefined }).toEqual({ ...stored(routine()), plan: undefined });
    expect(drafts().map((d) => d.id)).toEqual([4]);
    for (const id of [1, 2, 3]) expect(plans.get(id)?.status).toBe("archived");
    expect(logOf()).toMatchObject({ rounds: 3, concerns: [1, 1, 2], outcome: "caution" });
  });

  it("when the trainer saves nothing in its correction, the loop ends and the pending concerns are marked", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine(), null];
    physioScript = [[benchConcern]];
    const answer = await askTrainerWithReview(deps(), "Rutina", {});
    expect(reviewed).toHaveLength(1);
    expect(answer).toMatchObject({
      reply: "Borrador 1 guardado.",
      draftPlanId: 2,
      injuryRelated: true,
      review: { rounds: 1, cautions: [{ day: "Torso", exercise: "Press banca", note: "Carga moderada por el hombro" }] },
    });
    expect(drafts().map((d) => d.id)).toEqual([2]);
    expect(plans.get(1)?.status).toBe("archived");
    expect(logOf()).toMatchObject({ rounds: 1, concerns: [1], outcome: "caution" });
  });

  it("a concern about an exercise the routine does not have is ignored", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine()];
    physioScript = [[dipsConcern]];
    const answer = await askTrainerWithReview(deps(), "Rutina", {});
    expect(answer.review).toEqual({ rounds: 1, cautions: [] });
    expect(trainerRequests).toHaveLength(1);
  });

  it("when the physio fails, the drafts of the loop are archived and nothing is left pending", async () => {
    injuries.record(SHOULDER, NOW);
    plans.saveDraft("diet", { x: 1 }, "Dieta", NOW);
    trainerScript = [routine(), routine("Press inclinado con mancuernas")];
    physioScript = [[benchConcern], new Error("provider down")];
    const error = await askTrainerWithReview(deps(), "Rutina", {}).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RoutineReviewError);
    expect((error as RoutineReviewError).message).toMatch(/no se pudo completar la revisión del fisioterapeuta/i);
    expect(((error as RoutineReviewError).cause as Error).message).toBe("provider down");
    expect(drafts()).toEqual([]);
    // Another type of plan is left alone.
    expect(plans.listDrafts("diet")).toHaveLength(1);
    expect(logOf()).toMatchObject({ rounds: 2, concerns: [1], outcome: "failed" });
  });

  it("when the trainer fails in its correction, the drafts of the loop are archived too", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [routine(), new Error("provider down")];
    physioScript = [[benchConcern]];
    await expect(askTrainerWithReview(deps(), "Rutina", {})).rejects.toBeInstanceOf(RoutineReviewError);
    expect(drafts()).toEqual([]);
  });

  it("a failure of the trainer's first answer is not a review failure: it goes as it was", async () => {
    injuries.record(SHOULDER, NOW);
    trainerScript = [new Error("boom")];
    const error = await askTrainerWithReview(deps(), "Rutina", {}).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(RoutineReviewError);
    expect((error as Error).message).toBe("boom");
  });
});

it.each([
  ["brings none", undefined, ["https://ejemplo.es/hombro"]],
  ["brings its own", ["https://ejemplo.es/otra"], ["https://ejemplo.es/hombro", "https://ejemplo.es/otra"]],
])("keeps the web sources of the first answer when a correction %s", async (_name, corrected, expected) => {
  injuries.record(SHOULDER, NOW);
  const webSources = { kind: "consulted" as const, urls: ["https://ejemplo.es/hombro"] };
  trainerScript = [routine(), routine("Press con mancuernas")];
  physioScript = [[benchConcern], []];
  const base = deps();
  let first = true;
  const trainer = {
    ask: async (request: string, options: { generic?: boolean }) => {
      const answer = await base.trainer.ask(request, options);
      if (!first) return corrected === undefined ? answer : { ...answer, webSources: { kind: "consulted" as const, urls: corrected } };
      first = false;
      return { ...answer, webSources };
    },
  };
  expect((await askTrainerWithReview({ ...base, trainer }, "Rutina", {})).webSources).toEqual({ kind: "consulted", urls: expected });
});

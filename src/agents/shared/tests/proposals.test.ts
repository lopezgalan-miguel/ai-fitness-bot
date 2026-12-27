import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { ExercisesRepo } from "../../../storage/repos/exercises-repo.ts";
import { InjuriesRepo } from "../../../storage/repos/injuries-repo.ts";
import { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import type { Chat } from "../../../storage/repos/message-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProposalsRepo } from "../../../storage/repos/proposals-repo.ts";
import { confirmInjuryRestrictions } from "../../manager/tools/injuries.ts";
import { confirmMeal, deleteMeal } from "../../manager/tools/meals.ts";
import { activatePlan } from "../../manager/tools/plans.ts";
import { createProposalTracker, type ProposalTracker } from "../proposals.ts";

const USER_ID = 111111111;
const at = (time: string) => new Date(`2026-01-15T${time}Z`);

let clock: Date;
let plans: PlansRepo;
let meals: MealsRepo;
let injuries: InjuriesRepo;
let tracker: ProposalTracker;
let deps: Parameters<typeof activatePlan>[0] & Parameters<typeof confirmMeal>[0] & Parameters<typeof confirmInjuryRestrictions>[0];

beforeEach(() => {
  const db = openDatabase(":memory:");
  plans = new PlansRepo(db, USER_ID);
  meals = new MealsRepo(db, USER_ID);
  injuries = new InjuriesRepo(db, USER_ID);
  clock = at("12:00:00");
  tracker = createProposalTracker({ repo: new ProposalsRepo(db, USER_ID), now: () => clock });
  const logger = createLogger("error", () => {});
  deps = { plans, meals, injuries, exercises: new ExercisesRepo(db, USER_ID), logger, timezone: "Europe/Madrid", turnStartedAt: clock, proposals: tracker };
});

/** A turn: the message was sent at `sent`, the turn runs at `runs` and its reply is delivered at `delivered`, or never. */
function turn<T>(chat: Chat, sent: string, runs: string, delivered: string | null, act: () => T): T {
  clock = at(runs);
  deps.turnStartedAt = clock;
  tracker.begin(chat, at(sent));
  const result = act();
  const onDelivered = tracker.seal();
  if (delivered !== null) {
    clock = at(delivered);
    onDelivered?.();
  }
  return result;
}
const draft = () => plans.saveDraft("diet", {}, "Primera dieta", clock).id;
const meal = () => meals.savePending({ description: "Arroz", eatenAt: clock, items: [], totals: { kcal: 1, proteinG: 1, carbsG: 1, fatG: 1 }, origin: "text", confidence: "high" }, clock).id;

describe("what a yes confirms", () => {
  it("nothing that arrived after it was sent, although it already existed", () => {
    const id = turn("dietitian", "12:00:00", "12:00:01", "12:01:00", draft);
    // Sent while the dietitian was still writing.
    expect(turn("dietitian", "12:00:30", "12:01:01", "12:01:05", () => activatePlan(deps, { planId: id }))).toMatchObject({ ok: false });
    expect(plans.get(id)?.status).toBe("draft");
    // It was shown again in that reply: now it does.
    expect(turn("dietitian", "12:02:00", "12:02:00", "12:02:05", () => activatePlan(deps, { planId: id }))).toMatchObject({ ok: true });
  });

  it("a yes in the same second as the delivery counts: Telegram dates in whole seconds", () => {
    const id = turn("manager", "12:00:00", "12:00:01", "12:00:09.900", draft);
    expect(turn("manager", "12:00:09", "12:00:11", null, () => activatePlan(deps, { planId: id }))).toMatchObject({ ok: true });
  });

  it("nothing of a message that never arrived, until it is shown again", () => {
    const id = turn("manager", "12:00:00", "12:00:01", null, meal);
    expect(turn("manager", "12:05:00", "12:05:00", "12:05:02", () => confirmMeal(deps, { mealId: id }))).toMatchObject({ ok: false });
    expect(turn("manager", "12:06:00", "12:06:00", null, () => confirmMeal(deps, { mealId: id }))).toMatchObject({ ok: true });
  });

  it("nothing shown in another chat, unless the user names it or is asked here", () => {
    const first = turn("dietitian", "12:00:00", "12:00:01", "12:00:05", meal);
    const loose = turn("manager", "12:01:00", "12:01:00", "12:01:05", () => confirmMeal(deps, { mealId: first }));
    expect(loose).toMatchObject({ ok: false, error: expect.stringContaining("en el chat de la nutricionista") });
    expect(turn("manager", "12:02:00", "12:02:00", "12:02:05", () => confirmMeal(deps, { mealId: first }))).toMatchObject({ ok: true });

    const second = turn("dietitian", "12:03:00", "12:03:01", "12:03:05", meal);
    expect(turn("manager", "12:04:00", "12:04:00", null, () => confirmMeal(deps, { mealId: second, named: true }))).toMatchObject({ ok: true });
  });

  it("naming it does not confirm what the user has not seen", () => {
    const id = turn("trainer", "12:00:00", "12:00:01", null, draft);
    expect(turn("manager", "12:01:00", "12:01:00", null, () => activatePlan(deps, { planId: id, named: true }))).toMatchObject({ ok: false });
  });

  it("not the restrictions that changed after being shown", () => {
    const id = turn("trainer", "12:00:00", "12:00:01", "12:00:05", () =>
      injuries.record({ zone: "Hombro", description: "Molestia", diagnosed: false, restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: [] } }, clock),
    );
    turn("trainer", "12:01:00", "12:01:00", null, () => injuries.update(id, { restrictions: { avoidPatterns: ["squat"], avoidMuscleGroups: [] } }, clock));
    expect(turn("trainer", "12:02:00", "12:02:00", "12:02:01", () => confirmInjuryRestrictions(deps, { injuryId: id }))).toMatchObject({ ok: false });
    expect(turn("trainer", "12:03:00", "12:03:00", null, () => confirmInjuryRestrictions(deps, { injuryId: id }))).toMatchObject({ ok: true });
  });

  it("a deletion only once its question arrived", () => {
    const id = meal();
    meals.confirm(id, clock);
    expect(turn("dietitian", "12:01:00", "12:01:00", "12:01:20", () => deleteMeal(deps, { mealId: id }))).toMatchObject({ ok: true, deleted: false });
    expect(turn("dietitian", "12:01:10", "12:01:21", "12:01:30", () => deleteMeal(deps, { mealId: id }))).toMatchObject({ ok: false });
    expect(turn("dietitian", "12:02:00", "12:02:00", null, () => deleteMeal(deps, { mealId: id }))).toMatchObject({ ok: true, deleted: true });
  });

  it("a failed turn shows nothing", () => {
    turn("manager", "12:00:00", "12:00:01", "12:00:05", () => (draft(), tracker.failed()));
    expect(turn("manager", "12:01:00", "12:01:00", null, () => activatePlan(deps, { planId: 1 }))).toMatchObject({ ok: false });
  });

  it("a specialist activates only its own type of plan", () => {
    const id = turn("trainer", "12:00:00", "12:00:01", "12:00:05", draft);
    expect(turn("trainer", "12:01:00", "12:01:00", null, () => activatePlan({ ...deps, planType: "training" }, { planId: id }))).toMatchObject({ ok: false });
  });
});

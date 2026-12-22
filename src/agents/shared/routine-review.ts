import { withCautions, type RoutineCaution, type RoutineConcern, type RoutinePlan } from "../../domain/training.ts";
import type { Logger } from "../../logger.ts";
import type { InjuriesRepo } from "../../storage/repos/injuries-repo.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { PhysioReview } from "../physio/agent.ts";
import type { TrainerAnswer } from "../trainer/agent.ts";
import { mergeSources } from "./web-search.ts";
import type { StoredRoutinePlan } from "../trainer/tools/index.ts";

/** At most three reviews of the physio, and so two corrections of the trainer. */
export const MAX_PHYSIO_REVIEWS = 3;

/** How the review went: the rounds of the physio and the exercises left with a caution (none if it approved). */
export type RoutineReview = { rounds: number; cautions: RoutineCaution[] };

/** The trainer's answer after the review: the draft it points to is the one left pending. */
export type ReviewedTrainerAnswer = TrainerAnswer & { review: RoutineReview | null };

export type RoutineReviewDeps = {
  plans: PlansRepo;
  injuries: Pick<InjuriesRepo, "listActive">;
  trainer: { ask(request: string, options: { generic?: boolean }): Promise<TrainerAnswer> };
  physio: { review(plan: RoutinePlan): Promise<PhysioReview> };
  logger: Logger;
  now: () => Date;
};

/**
 * The review could not be completed: a call of the physio or the trainer failed inside the loop.
 * With active injuries a routine is never delivered without a review, so its drafts are archived.
 */
export class RoutineReviewError extends Error {
  constructor(cause: unknown) {
    super("No se pudo completar la revisión del fisioterapeuta de la rutina.", { cause });
    this.name = "RoutineReviewError";
  }
}

const concernLine = (c: RoutineConcern) =>
  `- ${c.day}: ${c.exercise}: ${c.reason}.${c.suggestion === undefined ? "" : ` Sugerencia: ${c.suggestion}.`}`;

/** What the code asks the trainer when the physio has concerns about a draft: the concerns word for word and the draft's id. */
export function correctionRequest(planId: number, concerns: RoutineConcern[]): string {
  return [
    `El fisioterapeuta ha revisado el borrador de rutina (plan ${planId}) por las lesiones activas y tiene estos reparos:`,
    ...concerns.map(concernLine),
    "Cambia solo los ejercicios señalados para resolver el reparo, sin tocar lo demás, y guarda la rutina corregida " +
      "con save_plan (como variación o como rutina nueva, lo que corresponda). Después resume la rutina como siempre.",
  ].join("\n");
}

/**
 * Asks the trainer and, if it saved a routine draft while there are active injuries, has the physio
 * review it. The loop is coordinated by code, never by the agents: neither calls the other.
 *
 * - Round 1: the physio reviews the draft. Without concerns, it ends.
 * - With concerns and fewer than three reviews: the trainer corrects the draft and the physio reviews
 *   the new one. If the trainer saves no new draft, the loop ends with those concerns pending.
 * - Concerns left after the last round are marked: a new version of the draft carries a caution on
 *   each of those exercises. Plans are versioned, never overwritten.
 *
 * Only the last draft stays pending; the drafts of the loop before it are archived. If a call fails
 * inside the loop, every draft of the loop is archived and a RoutineReviewError is thrown. A failure
 * of the trainer's first answer is not part of the review and goes as it was.
 */
export async function askTrainerWithReview(
  deps: RoutineReviewDeps,
  request: string,
  options: { generic?: boolean },
): Promise<ReviewedTrainerAnswer> {
  const first = await deps.trainer.ask(request, options);
  if (first.draftPlanId === null || deps.injuries.listActive().length === 0) return { ...first, review: null };

  const loop = [first.draftPlanId];
  let answer = first;
  /** A correction changes only the flagged exercises: the pages of every answer stand behind the routine. */
  let webSources = first.webSources;
  let draftId = first.draftPlanId;
  let concerns: RoutineConcern[] = [];
  let rounds = 0;
  /** Concerns of each round: only their number goes to the log. */
  const perRound: number[] = [];
  const tokens = { input: 0, output: 0 };
  const log = (outcome: "ok" | "caution" | "failed") =>
    deps.logger.info("routine_review", {
      rounds,
      concerns: perRound,
      outcome,
      inputTokens: tokens.input,
      outputTokens: tokens.output,
    });

  /** The draft left pending: the last one of the loop, or its version with cautions. */
  let pending: number;
  let cautions: RoutineCaution[] = [];
  try {
    for (;;) {
      rounds += 1;
      const review = await deps.physio.review(contentOf(deps.plans, draftId).content.plan);
      tokens.input += review.tokens.input;
      tokens.output += review.tokens.output;
      concerns = review.concerns;
      perRound.push(concerns.length);
      if (concerns.length === 0 || rounds >= MAX_PHYSIO_REVIEWS) break;
      const corrected = await deps.trainer.ask(correctionRequest(draftId, concerns), options);
      if (corrected.draftPlanId === null || corrected.draftPlanId === draftId) break;
      loop.push(corrected.draftPlanId);
      answer = corrected;
      webSources = mergeSources([webSources, corrected.webSources]);
      draftId = corrected.draftPlanId;
    }
    if (concerns.length > 0) {
      // The concerns left are marked on a new version of the last draft: a plan is never overwritten.
      const { content, reason } = contentOf(deps.plans, draftId);
      const marked = withCautions(content.plan, concerns);
      cautions = marked.cautions;
      pending = deps.plans.saveDraft(
        "training",
        { ...content, plan: marked.plan },
        `${reason} Con avisos de cuidado del fisioterapeuta.`,
        deps.now(),
      ).id;
      loop.push(pending);
    } else pending = draftId;
  } catch (error) {
    for (const id of loop) deps.plans.archiveDraft(id);
    log("failed");
    throw new RoutineReviewError(error);
  }
  for (const id of loop) if (id !== pending) deps.plans.archiveDraft(id);
  log(cautions.length > 0 ? "caution" : "ok");
  return {
    ...answer,
    draftPlanId: pending,
    injuryRelated: true,
    review: { rounds, cautions },
    ...(webSources === undefined ? {} : { webSources }),
  };
}

function contentOf(plans: PlansRepo, id: number): { content: StoredRoutinePlan; reason: string } {
  const draft = plans.get(id);
  if (draft === null) throw new Error(`Plan ${id} not found`);
  return { content: draft.content as StoredRoutinePlan, reason: draft.reason };
}

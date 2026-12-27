import { chatTools, runSpecialistTurn, type ChatAgent, type SpecialistChatDeps } from "../shared/chat.ts";
import { isCreditExhausted, spendLimitOf } from "../shared/errors.ts";
import { askTrainerWithReview, RoutineReviewError, type RoutineReviewDeps } from "../shared/routine-review.ts";
import type { Turn } from "../shared/turn.ts";
import { createWebSession, SPECIALIST_WEB_SEARCHES, webSearchTools } from "../shared/web-search.ts";
import { trainerSections } from "./agent.ts";
import { createTrainerTools, type TrainerToolDeps } from "./tools/index.ts";

export type TrainerChatDeps = SpecialistChatDeps & TrainerToolDeps & { chat: "trainer"; physio: RoutineReviewDeps["physio"] };

/** The review failed for a reason of its own: nothing of the turn is kept, and the user is told so. */
export class UnreviewedRoutineError extends Error {
  constructor(cause: unknown) {
    super("The routine could not be reviewed", { cause });
    this.name = "UnreviewedRoutineError";
  }
}

/** The trainer talking with the user. It never calls the manager. */
export function createTrainerChat(deps: TrainerChatDeps): ChatAgent {
  return {
    async runTurn(text, options) {
      const startedAt = deps.now();
      let draftPlanId: number | null = null;
      let injuryRelated = false;
      const web = deps.webSearch
        ? createWebSession({ source: deps.webSearch, maxSearches: SPECIALIST_WEB_SEARCHES, agent: "trainer", request: text, logger: deps.logger })
        : null;
      // The tools read `generic` on each call: accepting it in the turn is enough.
      const toolDeps: TrainerToolDeps = { ...deps, generic: false };
      const tools = {
        ...createTrainerTools(toolDeps, { onDraftSaved: (id) => (draftPlanId = id), onInjuryRelated: () => (injuryRelated = true) }),
        ...webSearchTools(web),
        ...chatTools(deps, startedAt, () => (toolDeps.generic = true)),
      };

      /** Code has the physio review the routine; its concerns go on in this turn, before the user reads anything. */
      const reviewed = async (turn: Turn) => {
        let first = true;
        const answer = await askTrainerWithReview(
          {
            ...deps,
            trainer: {
              ask: async (request) => {
                draftPlanId = null;
                const reply = await turn.answer(first ? undefined : request);
                first = false;
                return { reply: reply ?? "", draftPlanId, injuryRelated };
              },
            },
          },
          text,
          {},
        ).catch((error: unknown) => {
          if (!(error instanceof RoutineReviewError)) throw error;
          const { cause } = error;
          throw isCreditExhausted(cause) || spendLimitOf(cause) !== null ? cause : new UnreviewedRoutineError(cause);
        });
        const cautions = answer.review?.cautions ?? [];
        // What the last review left is written by code: the model never saw it as final.
        const notes = cautions.length === 0 ? "" : `\n\nCon cuidado, según el fisioterapeuta:\n${cautions.map((c) => `- ${c.day}: ${c.exercise}. ${c.note}`).join("\n")}`;
        return { text: answer.reply === "" ? undefined : answer.reply + notes, injuryRelated: answer.injuryRelated };
      };

      return runSpecialistTurn(deps, {
        text,
        options,
        startedAt,
        sections: () => trainerSections(deps, startedAt),
        tools,
        reply: reviewed,
        injuryRelated: () => injuryRelated,
        webSources: () => web?.sources() ?? null,
      });
    },
  };
}

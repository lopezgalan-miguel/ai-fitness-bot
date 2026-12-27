import { chatTools, runSpecialistTurn, userWords, type ChatAgent, type SpecialistChatDeps, type SpecialistReply } from "../shared/chat.ts";
import { consultTool, type Consultant } from "../shared/consult.ts";
import { isCreditExhausted, spendLimitOf } from "../shared/errors.ts";
import { askTrainerWithReview, RoutineReviewError, type ReviewedTrainerAnswer, type RoutineReviewDeps } from "../shared/routine-review.ts";
import type { Turn } from "../shared/turn.ts";
import { createWebSession, SPECIALIST_WEB_SEARCHES, webSearchTools } from "../shared/web-search.ts";
import { trainerSections } from "./agent.ts";
import { createTrainerTools, type TrainerToolDeps } from "./tools/index.ts";

export type TrainerChatDeps = SpecialistChatDeps & TrainerToolDeps & { chat: "trainer"; physio: RoutineReviewDeps["physio"]; dietitian: Consultant };

export const UNREVIEWED_ROUTINE_REPLY =
  "El fisioterapeuta no ha podido revisar la rutina y, con una lesión de por medio, no te la doy sin que la vea. Pídemela otra vez en un momento.";
const LOGGED_ANYWAY = "Lo que me has contado de tus entrenos sí está guardado.";
const LOG_TOOLS = new Set(["log_workout", "log_activity", "correct_workout", "correct_activity", "delete_log"]);

/** The trainer talking with the user. It never calls the manager, and consults the dietitian at most once per message. */
export function createTrainerChat(deps: TrainerChatDeps): ChatAgent {
  return {
    async runTurn(text, options) {
      const startedAt = deps.now();
      let draftPlanId: number | null = null;
      let injuryRelated = false;
      const web = deps.webSearch
        ? createWebSession({ source: deps.webSearch, maxSearches: SPECIALIST_WEB_SEARCHES, agent: "trainer", request: userWords(deps.messages, text), logger: deps.logger })
        : null;
      // The tools read `generic` on each call: accepting it in the turn is enough.
      const toolDeps: TrainerToolDeps = { ...deps, generic: false };
      const tools = {
        ...createTrainerTools(toolDeps, { onDraftSaved: (id) => (draftPlanId = id), onInjuryRelated: () => (injuryRelated = true) }),
        ...webSearchTools(web),
        ...chatTools(deps, startedAt, () => (toolDeps.generic = true)),
        consult_dietitian: consultTool(deps, "dietitian", deps.dietitian),
      };

      /** Code has the physio review the routine; its concerns go on in this turn, before the user reads anything. */
      const reviewed = async (turn: Turn): Promise<SpecialistReply> => {
        let first = true;
        const answer: ReviewedTrainerAnswer | null = await askTrainerWithReview(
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
          if (isCreditExhausted(cause) || spendLimitOf(cause) !== null) throw cause;
          return null;
        });
        // Only the routine is lost, already archived: a workout told in the same message stays.
        if (answer === null) {
          const logged = turn.toolResults().some((r) => LOG_TOOLS.has(r.toolName) && (r.output as { ok?: boolean }).ok === true);
          return { text: UNREVIEWED_ROUTINE_REPLY + (logged ? ` ${LOGGED_ANYWAY}` : ""), injuryRelated: true, withheld: true };
        }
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

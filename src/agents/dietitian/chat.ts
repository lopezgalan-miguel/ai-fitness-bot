import { mealTools } from "../manager/tools/meals.ts";
import { chatTools, runSpecialistTurn, userWords, type ChatAgent, type SpecialistChatDeps } from "../shared/chat.ts";
import { consultTool, type Consultant } from "../shared/consult.ts";
import { injuriesSection } from "../trainer/agent.ts";
import { createWebSession, SPECIALIST_WEB_SEARCHES } from "../shared/web-search.ts";
import { dietitianSections } from "./agent.ts";
import { createDietitianTools, type DietitianToolDeps } from "./tools/index.ts";

export type DietitianChatDeps = SpecialistChatDeps & Omit<DietitianToolDeps, "web" | "generic"> & { chat: "dietitian"; trainer: Consultant };

/** The dietitian talking with the user. It never calls the manager, and consults the trainer at most once per message. */
export function createDietitianChat(deps: DietitianChatDeps): ChatAgent {
  return {
    async runTurn(text, options) {
      const startedAt = deps.now();
      const web = deps.webSearch
        ? createWebSession({ source: deps.webSearch, maxSearches: SPECIALIST_WEB_SEARCHES, agent: "dietitian", request: userWords(deps.messages, text), logger: deps.logger })
        : null;
      // The tools read `generic` on each call: accepting it in the turn is enough.
      const toolDeps: DietitianToolDeps = { ...deps, web, generic: false };
      const tools = {
        ...createDietitianTools(toolDeps, () => {}),
        ...chatTools(deps, startedAt, () => (toolDeps.generic = true)),
        ...mealTools({ ...deps, turnStartedAt: startedAt }),
        consult_trainer: consultTool(deps, "trainer", deps.trainer),
      };
      const sections = async () => [...(await dietitianSections(deps, startedAt)), injuriesSection(deps.injuries.listActive())];
      return runSpecialistTurn(deps, { text, options, startedAt, sections, tools, webSources: () => web?.sources() ?? null });
    },
  };
}

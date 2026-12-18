import { isStepCount, ToolLoopAgent, type LanguageModel, type ModelMessage } from "ai";
import type { Logger } from "../../logger.ts";
import type { MessageRepo, StoredMessageInput } from "../../storage/repos/message-repo.ts";
import { startAtUserMessage } from "../../storage/repos/message-repo.ts";
import type { ProfileRepo } from "../../storage/repos/profile-repo.ts";
import type { GoalPhasesRepo } from "../../storage/repos/goal-phases-repo.ts";
import type { GoalPhases } from "../../domain/goal-phases.ts";
import { createTools } from "./tools/index.ts";
import { fileURLToPath } from "node:url";
import {
  buildInstructions,
  buildMessages,
  loadAgentKnowledge,
  profileSection,
  type AgentKnowledge,
  type Section,
} from "../shared/context.ts";
import { summarizeIfNeeded } from "./summarizer.ts";

export const INCOMPLETE_TURN_REPLY =
  "No he llegado a terminar la respuesta. ¿Me lo puedes repetir o concretar un poco más?";

/** The manager's instructions: shared persona plus its own prompt.md. It has no criteria file of its own. */
export function loadManagerKnowledge(knowledgeDir: string): AgentKnowledge {
  return loadAgentKnowledge({
    knowledgeDir,
    promptPath: fileURLToPath(new URL("./prompt.md", import.meta.url)),
  });
}

export function goalPhasesSection(goalPhases: GoalPhases | null): Section {
  if (goalPhases === null) {
    return {
      title: "Objetivo por fases",
      body: "Sin fases: cuando el perfil esté completo, acuerda con el usuario el objetivo final y sus fases.",
    };
  }
  const phases = goalPhases.phases.map((phase, i) => {
    const weeks = phase.approxWeeks === undefined ? "" : `, unas ${phase.approxWeeks} semanas`;
    const active = i === goalPhases.activePhase ? " (activa)" : "";
    return `${i + 1}. ${phase.name}: ${phase.focus}${weeks}${active}`;
  });
  return { title: "Objetivo por fases", body: [`Objetivo final: ${goalPhases.finalGoal}`, ...phases].join("\n") };
}

export type AgentDeps = {
  model: LanguageModel;
  profiles: ProfileRepo;
  messages: MessageRepo;
  goalPhases: GoalPhasesRepo;
  knowledge: AgentKnowledge;
  logger: Logger;
  maxSteps: number;
  historyMaxMessages: number;
  timezone: string;
  now?: () => Date;
};

export type Agent = { runTurn(text: string): Promise<string> };

function roleOf(message: ModelMessage): StoredMessageInput["role"] {
  if (message.role === "system") throw new Error("Unexpected system message in a response");
  return message.role;
}

export function createAgent(deps: AgentDeps): Agent {
  const { model, profiles, messages, goalPhases, knowledge, logger, maxSteps, historyMaxMessages, timezone } =
    deps;
  const now = deps.now ?? (() => new Date());
  const tools = createTools({ profiles, goalPhases, logger });

  return {
    async runTurn(text: string): Promise<string> {
      const startedAt = Date.now();
      await summarizeIfNeeded({ model, messages, historyMaxMessages, logger });

      // If summarizing failed, the window still never exceeds the configured size.
      const history = startAtUserMessage(messages.unsummarized().slice(-historyMaxMessages));
      const instructions = buildInstructions({
        knowledge,
        sections: [
          profileSection(profiles.get()),
          goalPhasesSection(goalPhases.get()),
          { title: "Plan activo", body: "Sin plan activo: la dieta y la rutina llegan con los especialistas." },
          {
            title: "Resumen de la conversación anterior",
            body: messages.getSummary()?.text ?? "Sin conversación anterior resumida.",
          },
        ],
        now: now(),
        timezone,
      });

      const agent = new ToolLoopAgent({
        model,
        instructions,
        tools,
        stopWhen: isStepCount(maxSteps),
      });
      const result = await agent.generate({ messages: buildMessages(history, text) });

      const response = result.responseMessages as ModelMessage[];
      const totalTokens = (result.usage.inputTokens ?? 0) + (result.usage.outputTokens ?? 0);
      messages.append([
        { role: "user", message: { role: "user", content: text } },
        ...response.map((message, i) => ({
          role: roleOf(message),
          message,
          tokens: i === response.length - 1 ? totalTokens : null,
        })),
      ]);

      logger.info("turn_completed", {
        steps: result.steps.length,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
        tools: [...new Set(result.steps.flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: result.stoppedBy,
        durationMs: Date.now() - startedAt,
      });

      const reply = result.text.trim();
      return reply === "" ? INCOMPLETE_TURN_REPLY : reply;
    },
  };
}

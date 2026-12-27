import { isStepCount, ToolLoopAgent, type LanguageModel, type ModelMessage, type ToolSet } from "ai";
import type { Logger } from "../../logger.ts";
import { startAtUserMessage, type Chat, type MessageRepo, type StoredMessage, type StoredMessageInput } from "../../storage/repos/message-repo.ts";
import { buildMessages, type Instructions } from "./context.ts";
import { systemMessages } from "./model.ts";
import { summarizeIfNeeded } from "./summarizer.ts";

export const INCOMPLETE_TURN_REPLY =
  "No he llegado a terminar la respuesta. ¿Me lo puedes repetir o concretar un poco más?";

export type TurnDeps = {
  chat: Chat;
  model: LanguageModel;
  messages: MessageRepo;
  logger: Logger;
  maxSteps: number;
  historyMaxMessages: number;
};

/** The conversation so far, summarized if it had grown too long. */
export async function loadHistory({ model, messages, historyMaxMessages, logger }: TurnDeps): Promise<StoredMessage[]> {
  await summarizeIfNeeded({ model, messages, historyMaxMessages, logger });
  // If summarizing failed, the window still never exceeds the configured size.
  return startAtUserMessage(messages.unsummarized().slice(-historyMaxMessages));
}

function roleOf(message: ModelMessage): StoredMessageInput["role"] {
  if (message.role === "system") throw new Error("Unexpected system message in a response");
  return message.role;
}

/**
 * One turn of a conversation with the user. Usually the model answers once; the code can go on with
 * another request before the user reads anything (the physio's review of a routine).
 */
export function openTurn(
  deps: TurnDeps,
  { history, text, instructions, tools }: { history: StoredMessage[]; text: string; instructions: Instructions; tools: ToolSet },
) {
  const startedAt = Date.now();
  const agent = new ToolLoopAgent({
    model: deps.model,
    instructions: systemMessages(instructions),
    tools,
    stopWhen: isStepCount(deps.maxSteps),
  });
  type Result = Awaited<ReturnType<typeof agent.generate>>;
  const sent = buildMessages(history, text);
  const results: Result[] = [];
  const steps = () => results.flatMap((result) => result.steps);
  const sum = (tokens: (result: Result) => number | undefined) => results.reduce((total, result) => total + (tokens(result) ?? 0), 0);

  return {
    /** The model's answer to the user or, with `more`, to what the code asks after it. Its text, if it wrote any. */
    async answer(more?: string): Promise<string | undefined> {
      if (more !== undefined) sent.push({ role: "user", content: more });
      const result = await agent.generate({ messages: sent });
      sent.push(...(result.responseMessages as ModelMessage[]));
      results.push(result);
      // The final step can be empty after a tool call even though an earlier step wrote the answer.
      return [...result.steps].reverse().map((step) => step.text.trim()).find((t) => t !== "");
    },
    toolCalls: () => steps().flatMap((step) => step.toolCalls),
    toolResults: () => steps().flatMap((step) => step.toolResults),
    /**
     * Stores the turn. `stored`: what the user sent, when the model read something else (a photo). What the
     * code asked in between is not part of the conversation: then, or with `onlyReply`, only the final reply is kept.
     */
    save(reply: string, { stored = text, onlyReply = false }: { stored?: string | undefined; onlyReply?: boolean } = {}): void {
      const totalTokens = sum((r) => r.usage.inputTokens) + sum((r) => r.usage.outputTokens);
      const response = results.length === 1 && !onlyReply ? (results[0]!.responseMessages as ModelMessage[]) : [{ role: "assistant" as const, content: reply }];
      deps.messages.append([
        { role: "user", message: { role: "user", content: stored } },
        ...response.map((message, i) => ({ role: roleOf(message), message, tokens: i === response.length - 1 ? totalTokens : null })),
      ]);
      deps.logger.info("turn_completed", {
        chat: deps.chat,
        steps: steps().length,
        inputTokens: sum((r) => r.usage.inputTokens),
        cacheReadTokens: sum((r) => r.usage.inputTokenDetails.cacheReadTokens),
        cacheWriteTokens: sum((r) => r.usage.inputTokenDetails.cacheWriteTokens),
        outputTokens: sum((r) => r.usage.outputTokens),
        tools: [...new Set(steps().flatMap((step) => step.toolCalls.map((call) => call.toolName)))],
        stoppedBy: results.at(-1)?.stoppedBy,
        durationMs: Date.now() - startedAt,
      });
    },
  };
}
export type Turn = ReturnType<typeof openTurn>;

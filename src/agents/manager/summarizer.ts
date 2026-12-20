import { generateText, type LanguageModel, type ModelMessage } from "ai";
import type { Logger } from "../../logger.ts";
import { startAtUserMessage, type MessageRepo, type StoredMessage } from "../../storage/repos/message-repo.ts";

export type SummarizerDeps = {
  model: LanguageModel;
  messages: MessageRepo;
  historyMaxMessages: number;
  logger: Logger;
};

const SUMMARY_INSTRUCTIONS = [
  "Resumes la conversación entre un preparador físico y su único usuario para que el preparador",
  "la recuerde más adelante. Escribe en español, en texto plano y en menos de 250 palabras.",
  "Conserva los hechos útiles: objetivos, preferencias, molestias, acuerdos, decisiones pendientes",
  "y preguntas sin responder. No incluyas cifras que no aparezcan en la conversación.",
].join(" ");

function contentToText(content: ModelMessage["content"]): string {
  if (typeof content === "string") return content;
  return content
    .map((part) => {
      if (part.type === "text") return part.text;
      if (part.type === "tool-call") return `[usa la herramienta ${part.toolName}]`;
      if (part.type === "tool-result") return `[resultado de ${part.toolName}]`;
      return `[${part.type}]`;
    })
    .join(" ");
}

const SPEAKER: Record<StoredMessage["role"], string> = {
  user: "Usuario",
  assistant: "Preparador",
  tool: "Herramienta",
};

function transcript(messages: StoredMessage[]): string {
  return messages.map((m) => `${SPEAKER[m.role]}: ${contentToText(m.message.content)}`).join("\n");
}

/**
 * When the unsummarized history exceeds `historyMaxMessages`, folds the oldest messages
 * (and the previous summary) into a new summary and keeps the most recent half, starting
 * on a user message. Returns whether a summary was written. A model failure is logged and
 * leaves everything as it was, so the user's turn can still go on.
 */
export async function summarizeIfNeeded(deps: SummarizerDeps): Promise<boolean> {
  const { model, messages, historyMaxMessages, logger } = deps;
  const all = messages.unsummarized();
  if (all.length <= historyMaxMessages) return false;

  const kept = startAtUserMessage(all.slice(-Math.floor(historyMaxMessages / 2)));
  const toSummarize = all.slice(0, all.length - kept.length);
  const last = toSummarize.at(-1);
  if (last === undefined) return false;

  const previous = messages.getSummary()?.text;
  const prompt = [
    previous ? `Resumen anterior:\n${previous}` : "No hay resumen anterior.",
    `Conversación nueva que añadir al resumen:\n${transcript(toSummarize)}`,
  ].join("\n\n");

  try {
    const result = await generateText({ model, instructions: SUMMARY_INSTRUCTIONS, prompt });
    messages.saveSummary(result.text.trim(), last.id);
    logger.info("history_summarized", { summarizedMessages: toSummarize.length, keptMessages: kept.length });
    return true;
  } catch (error) {
    logger.warn("summary_failed", { error: error instanceof Error ? error.name : typeof error });
    return false;
  }
}

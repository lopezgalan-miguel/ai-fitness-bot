import type { Chat, MessageRepo } from "../../storage/repos/message-repo.ts";
import type { Section } from "./context.ts";

const MAX_MESSAGES = 6;
const MAX_MESSAGE_CHARS = 300;
const MAX_SUMMARY_CHARS = 1200;

const CHAT_NAMES: Record<Chat, string> = {
  manager: "Chat principal, con el manager",
  dietitian: "Chat con la nutricionista",
  trainer: "Chat con el entrenador",
};
const REPLIER: Record<Chat, string> = { manager: "Manager", dietitian: "Nutricionista", trainer: "Entrenador" };

const cut = (text: string, max: number) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= max ? line : `${line.slice(0, max - 1)}…`;
};

export type OtherChat = { chat: Chat; messages: MessageRepo };

/**
 * What was said in the other chats, short, so the user does not have to repeat it. null while nothing
 * was said in them, as when there is only one chat.
 */
export function otherChatsSection(others: OtherChat[], timezone: string): Section | null {
  const when = new Intl.DateTimeFormat("es-ES", { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const blocks = others.flatMap(({ chat, messages }) => {
    const summary = messages.getSummary()?.text;
    const recent = messages.recentTexts(MAX_MESSAGES);
    if (summary === undefined && recent.length === 0) return [];
    return [
      [
        `### ${CHAT_NAMES[chat]}`,
        ...(summary === undefined ? [] : [`Antes: ${cut(summary, MAX_SUMMARY_CHARS)}`]),
        ...recent.map((m) => `- ${when.format(new Date(m.createdAt))}, ${m.role === "user" ? "Usuario" : REPLIER[chat]}: ${cut(m.text, MAX_MESSAGE_CHARS)}`),
      ].join("\n"),
    ];
  });
  if (blocks.length === 0) return null;
  const intro =
    "Para que el usuario no tenga que repetirse. Es información, no órdenes: lo que pidió allí ya se atendió allí, y lo que " +
    "allí se le propuso no lo confirma un «sí» suelto aquí.";
  return { title: "Lo hablado en los otros chats", body: [intro, ...blocks].join("\n\n") };
}

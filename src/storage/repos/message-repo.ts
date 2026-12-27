import type { DatabaseSync } from "node:sqlite";
import type { ModelMessage } from "ai";

/** The conversations of the user: the main chat, which is the manager's, and one with each of these specialists. */
export const CHATS = ["manager", "dietitian", "trainer"] as const;
export type Chat = (typeof CHATS)[number];

export type MessageRole = "user" | "assistant" | "tool";

export type StoredMessage = {
  id: number;
  role: MessageRole;
  message: ModelMessage;
  createdAt: string;
  tokens: number | null;
};

export type StoredMessageInput = {
  role: MessageRole;
  message: ModelMessage;
  tokens?: number | null;
};

export type ConversationSummary = { text: string; coversUpToId: number; updatedAt: string };

/**
 * Drops leading messages until the first user message, so a history window never
 * starts with a tool result whose call was cut off (providers reject that).
 */
export function startAtUserMessage(messages: StoredMessage[]): StoredMessage[] {
  const first = messages.findIndex((m) => m.role === "user");
  return first === -1 ? [] : messages.slice(first);
}

/** What was said in a message, without the calls to tools. */
function visibleText({ content }: ModelMessage): string {
  if (typeof content === "string") return content.trim();
  return content.flatMap((part) => (part.type === "text" ? [part.text.trim()] : [])).filter((text) => text !== "").join("\n");
}

const callsTools = ({ content }: ModelMessage) => typeof content !== "string" && content.some((part) => part.type === "tool-call");

export type VisibleMessage = { role: "user" | "assistant"; text: string; createdAt: string };

/** One conversation: each chat has its own history and its own summary. */
export class MessageRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;
  private readonly chat: Chat;

  constructor(db: DatabaseSync, userId: number, chat: Chat = "manager") {
    this.db = db;
    this.userId = userId;
    this.chat = chat;
  }

  /** Appends the messages of one turn atomically. */
  append(messages: StoredMessageInput[], now: Date = new Date()): void {
    const insert = this.db.prepare(
      "INSERT INTO messages (user_id, chat, role, content, created_at, tokens) VALUES (?, ?, ?, ?, ?, ?)",
    );
    this.db.exec("BEGIN");
    try {
      for (const { role, message, tokens } of messages) {
        insert.run(this.userId, this.chat, role, JSON.stringify(message), now.toISOString(), tokens ?? null);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Messages newer than the rolling summary, oldest first. */
  unsummarized(): StoredMessage[] {
    const coversUpTo = this.getSummary()?.coversUpToId ?? 0;
    return this.db
      .prepare(
        "SELECT id, role, content, created_at, tokens FROM messages WHERE user_id = ? AND chat = ? AND id > ? ORDER BY id",
      )
      .all(this.userId, this.chat, coversUpTo)
      .map((row) => ({
        id: Number(row.id),
        role: row.role as MessageRole,
        message: JSON.parse(String(row.content)) as ModelMessage,
        createdAt: String(row.created_at),
        tokens: row.tokens === null ? null : Number(row.tokens),
      }));
  }

  /** The last things said in this chat, oldest first, for the agents of the others. */
  recentTexts(limit: number): VisibleMessage[] {
    const turns: StoredMessage[][] = [];
    for (const m of this.unsummarized()) {
      if (m.role === "tool" || visibleText(m.message) === "") continue;
      if (m.role === "user" || turns.length === 0) turns.push([m]);
      else turns.at(-1)!.push(m);
    }
    // What the model writes next to a call to a tool only reaches the user if the turn has no other text.
    const read = turns.flatMap((turn) => {
      const answers = turn.filter((m) => m.role === "assistant");
      const final = answers.filter((m) => !callsTools(m.message));
      return [...turn.filter((m) => m.role === "user"), ...(final.length > 0 ? final : answers.slice(-1))];
    });
    return read.map((m) => ({ role: m.role as VisibleMessage["role"], text: visibleText(m.message), createdAt: m.createdAt })).slice(-limit);
  }

  getSummary(): ConversationSummary | null {
    const row = this.db
      .prepare("SELECT text, covers_up_to_id, updated_at FROM conversation_summary WHERE user_id = ? AND chat = ?")
      .get(this.userId, this.chat);
    if (row === undefined) return null;
    return {
      text: String(row.text),
      coversUpToId: Number(row.covers_up_to_id),
      updatedAt: String(row.updated_at),
    };
  }

  saveSummary(text: string, coversUpToId: number, now: Date = new Date()): void {
    this.db
      .prepare(
        `INSERT INTO conversation_summary (user_id, chat, text, covers_up_to_id, updated_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT (user_id, chat) DO UPDATE SET text = excluded.text,
           covers_up_to_id = excluded.covers_up_to_id, updated_at = excluded.updated_at`,
      )
      .run(this.userId, this.chat, text, coversUpToId, now.toISOString());
  }
}

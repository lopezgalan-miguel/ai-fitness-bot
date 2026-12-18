import type { DatabaseSync } from "node:sqlite";
import type { ModelMessage } from "ai";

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

export class MessageRepo {
  private readonly db: DatabaseSync;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  /** Appends the messages of one turn atomically. */
  append(messages: StoredMessageInput[], now: Date = new Date()): void {
    const insert = this.db.prepare(
      "INSERT INTO messages (role, content, created_at, tokens) VALUES (?, ?, ?, ?)",
    );
    this.db.exec("BEGIN");
    try {
      for (const { role, message, tokens } of messages) {
        insert.run(role, JSON.stringify(message), now.toISOString(), tokens ?? null);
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
      .prepare("SELECT id, role, content, created_at, tokens FROM messages WHERE id > ? ORDER BY id")
      .all(coversUpTo)
      .map((row) => ({
        id: Number(row.id),
        role: row.role as MessageRole,
        message: JSON.parse(String(row.content)) as ModelMessage,
        createdAt: String(row.created_at),
        tokens: row.tokens === null ? null : Number(row.tokens),
      }));
  }

  getSummary(): ConversationSummary | null {
    const row = this.db
      .prepare("SELECT text, covers_up_to_id, updated_at FROM conversation_summary WHERE id = 1")
      .get();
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
        `INSERT INTO conversation_summary (id, text, covers_up_to_id, updated_at) VALUES (1, ?, ?, ?)
         ON CONFLICT (id) DO UPDATE SET text = excluded.text,
           covers_up_to_id = excluded.covers_up_to_id, updated_at = excluded.updated_at`,
      )
      .run(text, coversUpToId, now.toISOString());
  }
}

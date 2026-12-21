import type { DatabaseSync } from "node:sqlite";
import type { PlanType } from "./plans-repo.ts";

/** Why a PDF was sent: a plan was activated, or the user asked with /pdf. */
export type DocumentTrigger = "activation" | "command";

export type DocumentInput = { type: PlanType; planId: number; planVersion: number; fileName: string; trigger: DocumentTrigger };
export type StoredDocument = DocumentInput & { id: number; createdAt: string };

const toDocument = (row: Record<string, unknown>): StoredDocument => ({
  id: Number(row.id),
  type: row.type as PlanType,
  planId: Number(row.plan_id),
  planVersion: Number(row.plan_version),
  fileName: String(row.file_name),
  trigger: row.trigger as DocumentTrigger,
  createdAt: String(row.created_at),
});

/** The PDFs generated for the user. Only the record: the file is regenerated from its plan. */
export class DocumentsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  record(input: DocumentInput, now: Date = new Date()): StoredDocument {
    const createdAt = now.toISOString();
    const result = this.db
      .prepare(
        `INSERT INTO documents (user_id, type, plan_id, plan_version, file_name, trigger, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(this.userId, input.type, input.planId, input.planVersion, input.fileName, input.trigger, createdAt);
    return { id: Number(result.lastInsertRowid), ...input, createdAt };
  }

  /** Newest first. */
  list(limit = 50): StoredDocument[] {
    return this.db
      .prepare("SELECT * FROM documents WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?")
      .all(this.userId, limit)
      .map(toDocument);
  }
}

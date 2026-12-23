import type { DatabaseSync } from "node:sqlite";

export type CallTokens = { inputTokens: number; cacheReadTokens: number; outputTokens: number };
export type AgentUsage = CallTokens & { agent: string; calls: number; failures: number };

/** Calls to the models per day (a local date) and agent. */
export class UsageRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Counts a call before it is made: calls at the same time see each other. */
  begin(date: string, agent: string): void {
    this.db
      .prepare(
        `INSERT INTO model_usage (user_id, date, agent, calls) VALUES (?, ?, ?, 1)
         ON CONFLICT (user_id, date, agent) DO UPDATE SET calls = calls + 1`,
      )
      .run(this.userId, date, agent);
  }

  finish(date: string, agent: string, { inputTokens, cacheReadTokens, outputTokens }: CallTokens): void {
    this.db
      .prepare(
        `UPDATE model_usage SET input_tokens = input_tokens + ?, cache_read_tokens = cache_read_tokens + ?, output_tokens = output_tokens + ?
         WHERE user_id = ? AND date = ? AND agent = ?`,
      )
      .run(inputTokens, cacheReadTokens, outputTokens, this.userId, date, agent);
  }

  fail(date: string, agent: string): void {
    this.db.prepare("UPDATE model_usage SET failures = failures + 1 WHERE user_id = ? AND date = ? AND agent = ?").run(this.userId, date, agent);
  }

  callsOn(date: string): number {
    return Number(this.db.prepare("SELECT coalesce(sum(calls), 0) AS n FROM model_usage WHERE user_id = ? AND date = ?").get(this.userId, date)?.n);
  }

  ofDay(date: string): AgentUsage[] {
    return this.db
      .prepare("SELECT * FROM model_usage WHERE user_id = ? AND date = ? ORDER BY agent")
      .all(this.userId, date)
      .map((row) => ({
        agent: String(row.agent),
        calls: Number(row.calls),
        failures: Number(row.failures),
        inputTokens: Number(row.input_tokens),
        cacheReadTokens: Number(row.cache_read_tokens),
        outputTokens: Number(row.output_tokens),
      }));
  }
}

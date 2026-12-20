import type { DatabaseSync } from "node:sqlite";
import { goalPhasesSchema, type GoalPhases, type GoalPhasesInput } from "../../domain/goal-phases.ts";

export class GoalPhasesRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  get(): GoalPhases | null {
    const row = this.db.prepare("SELECT data FROM goal_phases WHERE user_id = ?").get(this.userId);
    if (row === undefined) return null;
    return goalPhasesSchema.parse(JSON.parse(String(row.data)));
  }

  /** Validates and replaces the user's goal phases. Throws if they are invalid. */
  save(input: GoalPhasesInput, now: Date = new Date()): GoalPhases {
    const goalPhases = goalPhasesSchema.parse(input);
    this.db
      .prepare(
        `INSERT INTO goal_phases (user_id, data, updated_at) VALUES (?, ?, ?)
         ON CONFLICT (user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`,
      )
      .run(this.userId, JSON.stringify(goalPhases), now.toISOString());
    return goalPhases;
  }
}

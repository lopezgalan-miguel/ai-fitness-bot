import type { DatabaseSync } from "node:sqlite";
import type { Goal, GoalAgent, GoalStatus } from "../../domain/goals.ts";

export type GoalProposal = Pick<
  Goal,
  "agent" | "phaseIndex" | "metric" | "startValue" | "targetValue" | "unit" | "deadline"
>;

type Row = Record<string, unknown>;

function toGoal(row: Row): Goal {
  return {
    id: Number(row.id),
    agent: row.agent as GoalAgent,
    phaseIndex: Number(row.phase_index),
    metric: String(row.metric),
    startValue: Number(row.start_value),
    targetValue: Number(row.target_value),
    unit: String(row.unit),
    deadline: String(row.deadline),
    status: row.status as GoalStatus,
    proposedAt: String(row.proposed_at),
    confirmedAt: row.confirmed_at === null ? null : String(row.confirmed_at),
  };
}

export class GoalsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /**
   * Stores a goal as `proposed`; it only counts once the user confirms it. A new proposal
   * replaces the agent's earlier ones, so only the latest can be confirmed. Returns its id.
   */
  propose(goal: GoalProposal, now: Date = new Date()): number {
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("UPDATE goals SET status = 'replaced' WHERE user_id = ? AND agent = ? AND status = 'proposed'")
        .run(this.userId, goal.agent);
      const result = this.db
        .prepare(
          `INSERT INTO goals (user_id, agent, phase_index, metric, start_value, target_value, unit, deadline,
             status, proposed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?)`,
        )
        .run(
          this.userId,
          goal.agent,
          goal.phaseIndex,
          goal.metric,
          goal.startValue,
          goal.targetValue,
          goal.unit,
          goal.deadline,
          now.toISOString(),
        );
      this.db.exec("COMMIT");
      return Number(result.lastInsertRowid);
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Withdraws proposals made since `since`: used when the turn that made them failed. */
  withdrawProposalsSince(since: Date): void {
    this.db
      .prepare("UPDATE goals SET status = 'replaced' WHERE user_id = ? AND status = 'proposed' AND proposed_at >= ?")
      .run(this.userId, since.toISOString());
  }

  /** The user's goal is another one: neither its proposals nor its active goals count any more. Returns how many there were. */
  retireCurrent(): number {
    const { changes } = this.db
      .prepare("UPDATE goals SET status = 'replaced' WHERE user_id = ? AND status IN ('proposed', 'active')")
      .run(this.userId);
    return Number(changes);
  }

  get(id: number): Goal | null {
    const row = this.db.prepare("SELECT * FROM goals WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toGoal(row);
  }

  /** Proposals and active goals, oldest first. */
  listCurrent(): Goal[] {
    return this.db
      .prepare("SELECT * FROM goals WHERE user_id = ? AND status IN ('proposed', 'active') ORDER BY id")
      .all(this.userId)
      .map(toGoal);
  }

  /** Activates a proposal and marks the agent's previous active goal as replaced, atomically. */
  activate(id: number, now: Date = new Date()): void {
    const goal = this.get(id);
    if (goal === null) throw new Error(`Goal ${id} not found`);
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare("UPDATE goals SET status = 'replaced' WHERE user_id = ? AND agent = ? AND status = 'active'")
        .run(this.userId, goal.agent);
      this.db
        .prepare("UPDATE goals SET status = 'active', confirmed_at = ? WHERE user_id = ? AND id = ?")
        .run(now.toISOString(), this.userId, id);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
}

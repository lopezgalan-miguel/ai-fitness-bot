import type { DatabaseSync } from "node:sqlite";
import type { Intensity, SetEntry } from "../../domain/training.ts";

type Row = Record<string, unknown>;

const nullableText = (value: unknown) => (value === null || value === undefined ? null : String(value));
const nullableNumber = (value: unknown) => (value === null || value === undefined ? null : Number(value));

export type SetInput = { exerciseId: number; setNumber: number; reps: number; loadKg: number | null; rir?: number | null };

export type SessionInput = {
  /** Local calendar date, AAAA-MM-DD. */
  date: string;
  routineDay?: string | null;
  notes?: string | null;
  perceivedEffort?: number | null;
  /** Null: the user did not say. */
  durationMin?: number | null;
  sets: SetInput[];
};

export type LoggedSet = {
  exercise: string;
  setNumber: number;
  /** Seconds when `unit` says so. */
  reps: number;
  loadKg: number | null;
  rir: number | null;
  unit?: "seconds";
};

export type LoggedSession = {
  id: number;
  date: string;
  routineDay: string | null;
  notes: string | null;
  perceivedEffort: number | null;
  durationMin: number | null;
  sets: LoggedSet[];
};

export type ActivityInput = {
  date: string;
  type: string;
  durationMin: number;
  intensity: Intensity;
  routineDay?: string | null;
  notes?: string | null;
};
export type LoggedActivity = {
  id: number;
  date: string;
  type: string;
  durationMin: number;
  intensity: Intensity;
  notes: string | null;
  routineDay: string | null;
};

const toSetEntry = (row: Row): SetEntry => ({ reps: Number(row.reps), loadKg: nullableNumber(row.load_kg), rir: nullableNumber(row.rir) });

const toActivity = (row: Row): LoggedActivity => ({
  id: Number(row.id),
  date: String(row.date),
  type: String(row.type),
  durationMin: Number(row.duration_min),
  intensity: String(row.intensity) as Intensity,
  notes: nullableText(row.notes),
  routineDay: nullableText(row.routine_day),
});

/** Sessions in chronological order: by calendar date, then by when they were logged. */
const NEWEST_FIRST = "s.date DESC, s.id DESC";

/** Strength sessions with their sets, and the other activities (martial arts, cardio…). */
export class WorkoutsRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Saves a session and every set, or nothing if any set fails (e.g. an exercise not in this user's catalog). */
  logSession(session: SessionInput, now: Date = new Date()): number {
    this.db.exec("BEGIN");
    try {
      const result = this.db
        .prepare(
          `INSERT INTO workout_sessions (user_id, date, routine_day, notes, perceived_effort, duration_min, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(this.userId, session.date, session.routineDay ?? null, session.notes ?? null, session.perceivedEffort ?? null, session.durationMin ?? null, now.toISOString());
      const sessionId = Number(result.lastInsertRowid);
      this.insertSets(sessionId, session.sets);
      this.db.exec("COMMIT");
      return sessionId;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  private insertSets(sessionId: number, sets: SetInput[]): void {
    const statement = this.db.prepare(
      `INSERT INTO workout_sets (user_id, session_id, exercise_id, set_number, reps, load_kg, rir)
       SELECT ?, ?, id, ?, ?, ?, ? FROM exercises WHERE user_id = ? AND id = ?`,
    );
    for (const set of sets) {
      const inserted = statement.run(this.userId, sessionId, set.setNumber, set.reps, set.loadKg, set.rir ?? null, this.userId, set.exerciseId);
      if (Number(inserted.changes) !== 1) throw new Error(`Exercise ${set.exerciseId} not found`);
    }
  }

  session(id: number): LoggedSession | null {
    const row = this.db.prepare("SELECT * FROM workout_sessions WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : this.toSession(row);
  }

  /** Replaces a session and all its sets, or nothing if any set fails. It keeps when it was logged. */
  replaceSession(id: number, session: SessionInput): void {
    this.db.exec("BEGIN");
    try {
      const result = this.db
        .prepare("UPDATE workout_sessions SET date = ?, routine_day = ?, notes = ?, perceived_effort = ?, duration_min = ? WHERE user_id = ? AND id = ?")
        .run(session.date, session.routineDay ?? null, session.notes ?? null, session.perceivedEffort ?? null, session.durationMin ?? null, this.userId, id);
      if (Number(result.changes) !== 1) throw new Error(`Session ${id} not found`);
      this.db.prepare("DELETE FROM workout_sets WHERE user_id = ? AND session_id = ?").run(this.userId, id);
      this.insertSets(id, session.sets);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Deletes a session with its sets. False if there is none with that id. */
  deleteSession(id: number): boolean {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM workout_sets WHERE user_id = ? AND session_id = ?").run(this.userId, id);
      const result = this.db.prepare("DELETE FROM workout_sessions WHERE user_id = ? AND id = ?").run(this.userId, id);
      this.db.exec("COMMIT");
      return Number(result.changes) === 1;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  replaceActivity(id: number, activity: ActivityInput): void {
    this.db
      .prepare("UPDATE activity_sessions SET date = ?, type = ?, duration_min = ?, intensity = ?, routine_day = ?, notes = ? WHERE user_id = ? AND id = ?")
      .run(activity.date, activity.type, activity.durationMin, activity.intensity, activity.routineDay ?? null, activity.notes ?? null, this.userId, id);
  }

  deleteActivity(id: number): boolean {
    return Number(this.db.prepare("DELETE FROM activity_sessions WHERE user_id = ? AND id = ?").run(this.userId, id).changes) === 1;
  }

  /**
   * The sets of the exercise in the last session of an earlier day. One of the same day is part of the
   * same workout, told in several messages.
   */
  previousSetsFor(exerciseId: number, beforeSessionId: number): { sessionId: number; date: string; sets: SetEntry[] } | null {
    const current = this.db
      .prepare("SELECT date FROM workout_sessions WHERE user_id = ? AND id = ?")
      .get(this.userId, beforeSessionId);
    if (current === undefined) return null;
    const row = this.db
      .prepare(
        `SELECT s.id, s.date FROM workout_sessions s
         WHERE s.user_id = ? AND s.date < ?
           AND EXISTS (SELECT 1 FROM workout_sets w WHERE w.user_id = s.user_id AND w.session_id = s.id AND w.exercise_id = ?)
         ORDER BY ${NEWEST_FIRST} LIMIT 1`,
      )
      .get(this.userId, String(current.date), exerciseId);
    if (row === undefined) return null;
    const sessionId = Number(row.id);
    return { sessionId, date: String(row.date), sets: this.setsOf(sessionId, exerciseId) };
  }

  lastSession(): { id: number; date: string; routineDay: string | null } | null {
    const row = this.db
      .prepare(`SELECT s.id, s.date, s.routine_day FROM workout_sessions s WHERE s.user_id = ? ORDER BY ${NEWEST_FIRST} LIMIT 1`)
      .get(this.userId);
    return row === undefined ? null : { id: Number(row.id), date: String(row.date), routineDay: nullableText(row.routine_day) };
  }

  /**
   * The routine day of the newest log that has one, strength session or activity: by date, then by
   * when it was logged. It drives the rotation of /entreno.
   */
  lastRoutineDay(): string | null {
    const row = this.db
      .prepare(
        `SELECT routine_day, date, created_at FROM workout_sessions WHERE user_id = ? AND routine_day IS NOT NULL
         UNION ALL
         SELECT routine_day, date, created_at FROM activity_sessions WHERE user_id = ? AND routine_day IS NOT NULL
         ORDER BY date DESC, created_at DESC LIMIT 1`,
      )
      .get(this.userId, this.userId);
    return row === undefined ? null : String(row.routine_day);
  }

  /**
   * Deletes the sessions (with their sets) and the activities logged from `since` on (included): those
   * of a turn that failed, which the user never saw confirmed.
   */
  discardSince(since: Date): void {
    const at = since.toISOString();
    this.db.exec("BEGIN");
    try {
      this.db
        .prepare(
          `DELETE FROM workout_sets WHERE user_id = ?
             AND session_id IN (SELECT id FROM workout_sessions WHERE user_id = ? AND created_at >= ?)`,
        )
        .run(this.userId, this.userId, at);
      this.db.prepare("DELETE FROM workout_sessions WHERE user_id = ? AND created_at >= ?").run(this.userId, at);
      this.db.prepare("DELETE FROM activity_sessions WHERE user_id = ? AND created_at >= ?").run(this.userId, at);
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Sessions from a date on (included), oldest first, with their sets and exercise names. */
  sessions({ fromDate }: { fromDate: string }): LoggedSession[] {
    const rows = this.db
      .prepare("SELECT * FROM workout_sessions s WHERE s.user_id = ? AND s.date >= ? ORDER BY s.date, s.id")
      .all(this.userId, fromDate);
    return rows.map((row) => this.toSession(row));
  }

  private toSession(row: Row): LoggedSession {
    const sets = this.db
      .prepare(
        `SELECT e.name, e.measure, w.set_number, w.reps, w.load_kg, w.rir FROM workout_sets w JOIN exercises e ON e.id = w.exercise_id
         WHERE w.user_id = ? AND w.session_id = ? ORDER BY w.id`,
      )
      .all(this.userId, Number(row.id));
    return {
      id: Number(row.id),
      date: String(row.date),
      routineDay: nullableText(row.routine_day),
      notes: nullableText(row.notes),
      perceivedEffort: nullableNumber(row.perceived_effort),
      durationMin: nullableNumber(row.duration_min),
      sets: sets.map((set) => ({
        exercise: String(set.name),
        setNumber: Number(set.set_number),
        reps: Number(set.reps),
        loadKg: nullableNumber(set.load_kg),
        rir: nullableNumber(set.rir),
        ...(set.measure === "seconds" ? { unit: "seconds" as const } : {}),
      })),
    };
  }

  /** The sets of an exercise in each session it appears in, newest first. */
  exerciseProgress(exerciseId: number, limit: number): { sessionId: number; date: string; sets: SetEntry[] }[] {
    const rows = this.db
      .prepare(
        `SELECT s.id, s.date FROM workout_sessions s
         WHERE s.user_id = ?
           AND EXISTS (SELECT 1 FROM workout_sets w WHERE w.user_id = s.user_id AND w.session_id = s.id AND w.exercise_id = ?)
         ORDER BY ${NEWEST_FIRST} LIMIT ?`,
      )
      .all(this.userId, exerciseId, limit);
    return rows.map((row) => ({ sessionId: Number(row.id), date: String(row.date), sets: this.setsOf(Number(row.id), exerciseId) }));
  }

  logActivity(activity: ActivityInput, now: Date = new Date()): number {
    const result = this.db
      .prepare(
        `INSERT INTO activity_sessions (user_id, date, type, duration_min, intensity, routine_day, notes, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        this.userId,
        activity.date,
        activity.type,
        activity.durationMin,
        activity.intensity,
        activity.routineDay ?? null,
        activity.notes ?? null,
        now.toISOString(),
      );
    return Number(result.lastInsertRowid);
  }

  activity(id: number): LoggedActivity | null {
    const row = this.db.prepare("SELECT * FROM activity_sessions WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toActivity(row);
  }

  /** Activities from a date on (included), oldest first. */
  activities({ fromDate }: { fromDate: string }): LoggedActivity[] {
    return this.db
      .prepare("SELECT * FROM activity_sessions WHERE user_id = ? AND date >= ? ORDER BY date, id")
      .all(this.userId, fromDate)
      .map(toActivity);
  }

  private setsOf(sessionId: number, exerciseId: number): SetEntry[] {
    return this.db
      .prepare("SELECT reps, load_kg, rir FROM workout_sets WHERE user_id = ? AND session_id = ? AND exercise_id = ? ORDER BY set_number, id")
      .all(this.userId, sessionId, exerciseId)
      .map(toSetEntry);
  }
}

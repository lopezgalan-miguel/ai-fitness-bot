import type { DatabaseSync } from "node:sqlite";
import { exerciseKey, type Equipment, type Exercise, type ExerciseKind, type Fixture, type MovementPattern, type MuscleGroup } from "../../domain/training.ts";

export type ExerciseOrigin = "seed" | "user";
export type StoredExercise = Exercise & { id: number; origin: ExerciseOrigin };

const toExercise = (row: Record<string, unknown>): StoredExercise => ({
  id: Number(row.id),
  name: String(row.name),
  aliases: JSON.parse(String(row.aliases)) as string[],
  muscleGroup: String(row.muscle_group) as MuscleGroup,
  secondaryGroups: JSON.parse(String(row.secondary_groups)) as MuscleGroup[],
  patterns: JSON.parse(String(row.patterns)) as MovementPattern[],
  ...(row.equipment === null || row.equipment === undefined ? {} : { equipment: String(row.equipment) as Equipment }),
  ...(row.needs === null || row.needs === undefined ? {} : { needs: JSON.parse(String(row.needs)) as Fixture[] }),
  ...(row.measure === null || row.measure === undefined ? {} : { measure: String(row.measure) as "reps" | "seconds" }),
  ...(Number(row.explosive ?? 0) === 1 ? { explosive: true } : {}),
  ...(row.family === null || row.family === undefined ? {} : { family: String(row.family) }),
  ...(row.level === null || row.level === undefined ? {} : { level: Number(row.level) }),
  ...(row.kind === null || row.kind === undefined ? {} : { kind: String(row.kind) as ExerciseKind }),
  origin: String(row.origin) as ExerciseOrigin,
});

/** The optional columns, in the order of the INSERT statements. */
const optionalColumns = (e: Exercise) => [
  e.equipment ?? null,
  e.needs === undefined ? null : JSON.stringify(e.needs),
  e.measure ?? null,
  e.explosive === true ? 1 : 0,
  e.family ?? null,
  e.level ?? null,
  e.kind ?? null,
];

const keysOf = (exercise: Exercise) => [exercise.name, ...exercise.aliases].map(exerciseKey);

/** «sentadillas» → «sentadilla»: enough to find a word inside a name. Short words stay. */
const singular = (word: string) => (word.length > 4 ? word.replace(/(?<=[^aeiou])es$|s$/, "") : word);

const MAX_CANDIDATES = 5;

/** The exercise catalog: the author's seed plus the exercises the trainer adds by chat. */
export class ExercisesRepo {
  private readonly db: DatabaseSync;
  private readonly userId: number;

  constructor(db: DatabaseSync, userId: number) {
    this.db = db;
    this.userId = userId;
  }

  /** Loads the author's list. Exercises the user added (origin user) are kept as they are. */
  upsertSeed(exercises: Exercise[], now: Date = new Date()): void {
    const statement = this.db.prepare(
      `INSERT INTO exercises (user_id, name, name_key, aliases, muscle_group, secondary_groups, patterns, equipment, needs, measure, explosive, family, level, kind, origin, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'seed', ?)
       ON CONFLICT (user_id, name_key) DO UPDATE SET
         name = excluded.name, aliases = excluded.aliases, muscle_group = excluded.muscle_group,
         secondary_groups = excluded.secondary_groups, patterns = excluded.patterns, equipment = excluded.equipment,
         needs = excluded.needs, measure = excluded.measure, explosive = excluded.explosive, family = excluded.family, level = excluded.level, kind = excluded.kind,
         updated_at = excluded.updated_at
       WHERE exercises.origin = 'seed'`,
    );
    this.db.exec("BEGIN");
    try {
      for (const exercise of exercises) {
        statement.run(
          this.userId,
          exercise.name,
          exerciseKey(exercise.name),
          JSON.stringify(exercise.aliases),
          exercise.muscleGroup,
          JSON.stringify(exercise.secondaryGroups),
          JSON.stringify(exercise.patterns),
          ...optionalColumns(exercise),
          now.toISOString(),
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  /** Adds an exercise the user names. Throws if its name or an alias is already a name or alias. */
  add(exercise: Exercise, now: Date = new Date()): StoredExercise {
    const taken = new Set(this.all().flatMap(keysOf));
    const clash = [exercise.name, ...exercise.aliases].find((value) => taken.has(exerciseKey(value)));
    if (clash !== undefined) throw new Error(`Ya existe un ejercicio con ese nombre o alias: ${clash}`);
    const result = this.db
      .prepare(
        `INSERT INTO exercises (user_id, name, name_key, aliases, muscle_group, secondary_groups, patterns, equipment, needs, measure, explosive, family, level, kind, origin, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'user', ?)`,
      )
      .run(
        this.userId,
        exercise.name.trim(),
        exerciseKey(exercise.name),
        JSON.stringify(exercise.aliases),
        exercise.muscleGroup,
        JSON.stringify(exercise.secondaryGroups),
        JSON.stringify(exercise.patterns),
        ...optionalColumns(exercise),
        now.toISOString(),
      );
    return this.get(Number(result.lastInsertRowid)) as StoredExercise;
  }

  get(id: number): StoredExercise | null {
    const row = this.db.prepare("SELECT * FROM exercises WHERE user_id = ? AND id = ?").get(this.userId, id);
    return row === undefined ? null : toExercise(row);
  }

  /** The exercise whose name, or failing that an alias, has this key. The argument is keyed again, so a raw name works. */
  byKey(key: string): StoredExercise | null {
    const wanted = exerciseKey(key);
    const all = this.all();
    return (
      all.find((exercise) => exerciseKey(exercise.name) === wanted) ??
      all.find((exercise) => exercise.aliases.some((alias) => exerciseKey(alias) === wanted)) ??
      null
    );
  }

  all(): StoredExercise[] {
    return this.db.prepare("SELECT * FROM exercises WHERE user_id = ? ORDER BY id").all(this.userId).map(toExercise);
  }

  /** The next variants of its family, from the closest level up. */
  harderVariants(exercise: Exercise): StoredExercise[] {
    const { family, level } = exercise;
    if (family === undefined || level === undefined) return [];
    return this.all()
      .filter((e) => e.family === family && e.level !== undefined && e.level > level)
      .sort((a, b) => a.level! - b.level!);
  }

  /** `exact`: name or alias with the same key. `candidates`: others whose name or an alias contains every word (at most 5). */
  search(query: string): { exact: StoredExercise | null; candidates: StoredExercise[] } {
    const exact = this.byKey(query);
    const words = exerciseKey(query).split(" ").filter((word) => word !== "").map(singular);
    const candidates =
      words.length === 0
        ? []
        : this.all()
            .filter((exercise) => exercise.id !== exact?.id)
            .filter((exercise) => keysOf(exercise).some((key) => words.every((word) => key.includes(word))))
            .slice(0, MAX_CANDIDATES);
    return { exact, candidates };
  }
}

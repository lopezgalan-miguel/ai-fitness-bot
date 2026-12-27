import type { DatabaseSync } from "node:sqlite";
import { sql as initial } from "./001-initial.ts";
import { sql as goalPhases } from "./002-goal-phases.ts";
import { sql as goals } from "./003-goals.ts";
import { sql as diet } from "./004-diet.ts";
import { sql as foodNames } from "./005-food-names.ts";
import { sql as training } from "./006-training.ts";
import { sql as activityRoutineDay } from "./007-activity-routine-day.ts";
import { sql as documents } from "./008-documents.ts";
import { sql as usdaSpanishNames } from "./009-usda-spanish-names.ts";
import { sql as exerciseEquipment } from "./010-exercise-equipment.ts";
import { sql as foodUnits } from "./011-food-units.ts";
import { sql as seedSource } from "./012-seed-source.ts";
import { sql as meals } from "./013-meals.ts";
import { sql as usdaRelevance } from "./014-usda-relevance.ts";
import { sql as webFacts } from "./015-web-facts.ts";
import { sql as proactivity } from "./016-proactivity.ts";
import { sql as modelUsage } from "./017-model-usage.ts";
import { sql as bodyMeasurements } from "./018-body-measurements.ts";
import { sql as foodGroups } from "./019-food-groups.ts";
import { sql as exerciseDetails } from "./020-exercise-details.ts";
import { sql as exerciseKind } from "./021-exercise-kind.ts";
import { sql as mealType } from "./022-meal-type.ts";
import { sql as reports } from "./023-reports.ts";
import { sql as chats } from "./024-chats.ts";
import { sql as shownGoals } from "./025-shown-goals.ts";

type Migration = { version: number; sql: string };

/**
 * Numbered SQL migrations. They live in TypeScript modules so they reach `dist/`
 * with the build. Append new ones; never edit an applied one.
 */
export const MIGRATIONS: readonly Migration[] = [
  { version: 1, sql: initial },
  { version: 2, sql: goalPhases },
  { version: 3, sql: goals },
  { version: 4, sql: diet },
  { version: 5, sql: foodNames },
  { version: 6, sql: training },
  { version: 7, sql: activityRoutineDay },
  { version: 8, sql: documents },
  { version: 9, sql: usdaSpanishNames },
  { version: 10, sql: exerciseEquipment },
  { version: 11, sql: foodUnits },
  { version: 12, sql: seedSource },
  { version: 13, sql: meals },
  { version: 14, sql: usdaRelevance },
  { version: 15, sql: webFacts },
  { version: 16, sql: proactivity },
  { version: 17, sql: modelUsage },
  { version: 18, sql: bodyMeasurements },
  { version: 19, sql: foodGroups },
  { version: 20, sql: exerciseDetails },
  { version: 21, sql: exerciseKind },
  { version: 22, sql: mealType },
  { version: 23, sql: reports },
  { version: 24, sql: chats },
  { version: 25, sql: shownGoals },
];

/** Applies pending migrations in order, each in its own transaction. Returns the versions applied. */
export function migrate(db: DatabaseSync): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
  )`);
  const applied = new Set(
    db
      .prepare("SELECT version FROM schema_migrations")
      .all()
      .map((row) => Number(row.version)),
  );
  const done: number[] = [];
  for (const migration of MIGRATIONS) {
    if (applied.has(migration.version)) continue;
    db.exec("BEGIN");
    try {
      db.exec(migration.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(
        migration.version,
        new Date().toISOString(),
      );
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
    done.push(migration.version);
  }
  return done;
}

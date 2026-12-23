import type { DatabaseSync } from "node:sqlite";

/** Columns that hold JSON come out as data; any other text stays as it is. */
function readable(value: unknown): unknown {
  if (typeof value !== "string" || !/^[[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

/**
 * Everything the bot stores about the user, as JSON: every table with a `user_id`, so a new one is
 * never forgotten. Without the id itself, which is the Telegram one.
 */
export function exportData(db: DatabaseSync, userId: number, now: Date): string {
  const names = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all().map((row) => String(row.name));
  const tables: Record<string, unknown[]> = {};
  for (const name of names) {
    if (!db.prepare(`PRAGMA table_info("${name}")`).all().some((column) => column.name === "user_id")) continue;
    tables[name] = db
      .prepare(`SELECT * FROM "${name}" WHERE user_id = ? ORDER BY rowid`)
      .all(userId)
      .map(({ user_id: _, ...row }) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, readable(value)])));
  }
  const schemaVersion = Number(db.prepare("SELECT max(version) AS v FROM schema_migrations").get()?.v);
  return JSON.stringify({ exportedAt: now.toISOString(), schemaVersion, tables }, null, 2);
}

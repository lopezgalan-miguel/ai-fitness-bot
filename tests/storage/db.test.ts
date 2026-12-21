import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate } from "../../src/storage/migrations/index.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

describe("openDatabase", () => {
  it("applies migrations once", () => {
    const db = openDatabase(":memory:");
    expect(migrate(db)).toEqual([]);
    const versions = db.prepare("SELECT version FROM schema_migrations").all();
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }]);
  });

  it("upgrades a database that already applied the first training migration: activities gain their routine day", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version <= 6)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-20T22:05:26.092Z");
    }
    const columns = () => db.prepare("PRAGMA table_info(activity_sessions)").all().map((c) => c.name);
    expect(columns()).not.toContain("routine_day");
    expect(migrate(db)).toEqual([7, 8]);
    expect(columns()).toContain("routine_day");
  });

  it("creates the parent folder and keeps data across reopenings", () => {
    const path = join(mkdtempSync(join(tmpdir(), "coach-")), "nested", "coach.sqlite");
    const first = openDatabase(path);
    new ProfileRepo(first, USER_ID).save({ goal: "Ganar fuerza", heightCm: 180 });
    new MessageRepo(first, USER_ID).append([{ role: "user", message: { role: "user", content: "hola" } }]);
    new MessageRepo(first, USER_ID).saveSummary("Resumen", 1);
    new SettingsRepo(first, USER_ID).set("disclaimer_shown", "1");
    first.close();

    const second = openDatabase(path);
    expect(new ProfileRepo(second, USER_ID).get()).toEqual({ goal: "Ganar fuerza", heightCm: 180 });
    expect(new MessageRepo(second, USER_ID).getSummary()?.text).toBe("Resumen");
    expect(new SettingsRepo(second, USER_ID).get("disclaimer_shown")).toBe("1");
    second.close();
  });
});

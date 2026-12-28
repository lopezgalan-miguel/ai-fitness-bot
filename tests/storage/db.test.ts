import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RemindersRepo } from "../../src/storage/repos/reminders-repo.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { DatabaseSync } from "node:sqlite";
import { MIGRATIONS, migrate } from "../../src/storage/migrations/index.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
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
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }, { version: 7 }, { version: 8 }, { version: 9 }, { version: 10 }, { version: 11 }, { version: 12 }, { version: 13 }, { version: 14 }, { version: 15 }, { version: 16 }, { version: 17 }, { version: 18 }, { version: 19 }, { version: 20 }, { version: 21 }, { version: 22 }, { version: 23 }, { version: 24 }, { version: 25 }]);
  });

  it("upgrades a USDA cache from before the translator: its foods keep their English name until translated", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version <= 7)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-20T22:05:26.092Z");
    }
    db.prepare(
      "INSERT INTO foods_usda (user_id, fdc_id, name, kcal, protein_g, carbs_g, fat_g, fetched_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(USER_ID, 171477, "Chicken, broiler, breast, raw", 120, 22.5, 0, 2.6, "2026-12-20T22:05:26.092Z");
    expect(migrate(db)).toEqual([8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const foods = new FoodsRepo(db, USER_ID);
    expect(foods.getByRef("usda:171477")).toMatchObject({ name: "Chicken, broiler, breast, raw", sourceName: "Chicken, broiler, breast, raw" });
    expect(foods.usdaWithoutSpanishName()).toEqual([{ fdcId: 171477, name: "Chicken, broiler, breast, raw" }]);
  });

  it("forgets the USDA searches made before the relevance fix, and keeps the foods", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version < 14)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-22T01:00:00.000Z");
    }
    db.exec(`INSERT INTO food_search_cache VALUES (1, 'usda', 'potato roasted cooked', '["usda:7"]', 'x');
      INSERT INTO food_name_cache (user_id, name_key, refs, saved_at) VALUES (1, 'patata asada', '["usda:7"]', 'x');
      INSERT INTO foods_usda (user_id, fdc_id, name, kcal, protein_g, carbs_g, fat_g, fetched_at) VALUES (1, 7, 'Chicken', 223, 1, 1, 1, 'x');`);
    expect(migrate(db)).toEqual([14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    const count = (table: string) => Number(db.prepare(`SELECT count(*) AS n FROM ${table}`).get()?.n);
    expect([count("food_search_cache"), count("food_name_cache"), count("foods_usda")]).toEqual([0, 0, 1]);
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
    expect(migrate(db)).toEqual([7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25]);
    expect(columns()).toContain("routine_day");
  });

  it("brings the weights of the check-ins to the measurements", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version < 18)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "x");
    }
    db.exec(`INSERT INTO checkins (user_id, date, status, week, answers, asked_at) VALUES
      (1, '2026-01-04', 'done', '{}', '{"weightKg":80}', 'x'), (1, '2026-01-11', 'done', '{}', '{"energy":3}', 'x'),
      (1, '2026-01-18', 'skipped', '{}', NULL, 'x'), (1, '2026-01-25', 'done', '{}', '{"weightKg":79}', 'x'),
      (1, '2026-01-25', 'answered', '{}', '{"weightKg":78.5}', 'x'), (2, '2026-01-04', 'done', '{}', '{"weightKg":60}', 'x')`);
    expect(migrate(db)).toEqual([18, 19, 20, 21, 22, 23, 24, 25]);
    expect(db.prepare("SELECT user_id, date, weight_kg FROM body_measurements ORDER BY user_id, date").all().map((r) => ({ ...r }))).toEqual([
      { user_id: 1, date: "2026-01-04", weight_kg: 80 },
      { user_id: 1, date: "2026-01-25", weight_kg: 78.5 },
      { user_id: 2, date: "2026-01-04", weight_kg: 60 },
    ]);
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

  it("keeps the meals logged before the types, without one", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version < 22)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-20T22:05:26.092Z");
    }
    db.exec(`INSERT INTO meals (user_id, eaten_at, description, items, kcal, protein_g, carbs_g, fat_g, origin, confidence, status, created_at, confirmed_at)
      VALUES (1, '2026-01-15T12:30:00.000Z', 'Arroz', '[]', 400, 30, 40, 10, 'text', 'high', 'confirmed', '2026-01-15T12:31:00.000Z', '2026-01-15T12:32:00.000Z')`);
    expect(migrate(db)).toEqual([22, 23, 24, 25]);
    expect(new MealsRepo(db, 1).listConfirmed("2026-01-15", "2026-01-15", "Europe/Madrid")).toMatchObject([
      { description: "Arroz", type: null, replacesId: null, deleteRequestedAt: null, totals: { kcal: 400 } },
    ]);
  });

  it("keeps the reminders when their table is made again for the report", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version < 23)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-20T22:05:26.092Z");
    }
    db.exec(`INSERT INTO reminders (id, user_id, type, cron, text, ignore_quiet, active, since) VALUES
      (3, 1, 'workout', '30 7 * * 1,4', 'A entrenar', 1, 1, '2026-01-15T12:30:00.000Z'), (5, 1, 'checkin', '0 9 * * 0', NULL, 0, 0, '2026-01-10T12:30:00.000Z')`);
    expect(migrate(db)).toEqual([23, 24, 25]);
    const repo = new RemindersRepo(db, 1);
    expect(repo.list()).toMatchObject([
      { id: 3, type: "workout", schedule: { time: "07:30", days: ["mon", "thu"] }, text: "A entrenar", ignoreQuiet: true, active: true, since: "2026-01-15T12:30:00.000Z" },
      { id: 5, type: "checkin", active: false },
    ]);
    repo.ensureDefaults();
    expect(repo.list().map(({ type }) => type).sort()).toEqual(["checkin", "log", "report", "workout"]);
  });
});

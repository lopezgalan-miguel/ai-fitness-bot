import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";

// Two fictitious users sharing one database: v1 has one user, but every table carries user_id.
const ANA = 111111111;
const LUIS = 333333333;

describe("user_id in every table", () => {
  it("keeps each user's profile, messages, summary and settings apart", () => {
    const db = openDatabase(":memory:");
    new ProfileRepo(db, ANA).save({ goal: "Ana" });
    new MessageRepo(db, ANA).append([{ role: "user", message: { role: "user", content: "de Ana" } }]);
    new MessageRepo(db, ANA).saveSummary("resumen de Ana", 1);
    new SettingsRepo(db, ANA).set("disclaimer_shown", "1");

    expect(new ProfileRepo(db, LUIS).get()).toBeNull();
    expect(new MessageRepo(db, LUIS).unsummarized()).toEqual([]);
    expect(new MessageRepo(db, LUIS).getSummary()).toBeNull();
    expect(new SettingsRepo(db, LUIS).get("disclaimer_shown")).toBeNull();

    new ProfileRepo(db, LUIS).save({ goal: "Luis" });
    expect(new ProfileRepo(db, ANA).get()).toEqual({ goal: "Ana" });
  });

  it("has a user_id column in every data table", () => {
    const db = openDatabase(":memory:");
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != 'schema_migrations'")
      .all()
      .map((row) => String(row.name));
    expect(tables.length).toBeGreaterThan(0);
    for (const table of tables) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all().map((row) => String(row.name));
      expect(columns, table).toContain("user_id");
    }
  });
});

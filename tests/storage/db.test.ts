import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { migrate } from "../../src/storage/migrations/index.ts";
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
    expect(versions).toEqual([{ version: 1 }, { version: 2 }, { version: 3 }, { version: 4 }, { version: 5 }, { version: 6 }]);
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

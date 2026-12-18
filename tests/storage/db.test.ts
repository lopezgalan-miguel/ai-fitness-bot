import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { migrate } from "../../src/storage/migrations/index.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";

describe("openDatabase", () => {
  it("applies migrations once", () => {
    const db = openDatabase(":memory:");
    expect(migrate(db)).toEqual([]);
    const versions = db.prepare("SELECT version FROM schema_migrations").all();
    expect(versions).toEqual([{ version: 1 }]);
  });

  it("creates the parent folder and keeps data across reopenings", () => {
    const path = join(mkdtempSync(join(tmpdir(), "coach-")), "nested", "coach.sqlite");
    const first = openDatabase(path);
    new ProfileRepo(first).save({ goal: "Ganar fuerza", heightCm: 180 });
    new MessageRepo(first).append([{ role: "user", message: { role: "user", content: "hola" } }]);
    new MessageRepo(first).saveSummary("Resumen", 1);
    new SettingsRepo(first).set("disclaimer_shown", "1");
    first.close();

    const second = openDatabase(path);
    expect(new ProfileRepo(second).get()).toEqual({ goal: "Ganar fuerza", heightCm: 180 });
    expect(new MessageRepo(second).getSummary()?.text).toBe("Resumen");
    expect(new SettingsRepo(second).get("disclaimer_shown")).toBe("1");
    second.close();
  });
});

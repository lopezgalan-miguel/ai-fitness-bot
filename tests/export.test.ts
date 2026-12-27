import { describe, expect, it } from "vitest";
import { exportData } from "../src/export.ts";
import { openDatabase } from "../src/storage/db.ts";
import { MessageRepo } from "../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../src/storage/repos/profile-repo.ts";

describe("exportData", () => {
  it("has every table of the user, with JSON as data, and nobody else's rows nor the Telegram id", () => {
    const db = openDatabase(":memory:");
    new ProfileRepo(db, 111111111).save({ goal: "Ganar fuerza" });
    new ProfileRepo(db, 222222222).save({ goal: "Otra persona" });
    new MessageRepo(db, 111111111).append([{ role: "user", message: { role: "user", content: "[hola" } }]);
    const text = exportData(db, 111111111, new Date("2026-01-15T12:00:00Z"));
    const data = JSON.parse(text);
    const tables = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'").all();
    expect(Object.keys(data.tables).sort()).toEqual(tables.map((t) => String(t.name)).sort());
    expect(data).toMatchObject({ exportedAt: "2026-01-15T12:00:00.000Z", schemaVersion: 24 });
    expect(data.tables.messages[0].chat).toBe("manager");
    expect(data.tables.messages[0].content).toEqual({ role: "user", content: "[hola" });
    expect(text).toContain("Ganar fuerza");
    expect(text).not.toContain("Otra persona");
    expect(text).not.toContain("111111111");
  });
});

import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { MIGRATIONS, migrate } from "../../src/storage/migrations/index.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { ProposalsRepo } from "../../src/storage/repos/proposals-repo.ts";

const USER_ID = 111111111;
const said = (role: "user" | "assistant", content: string) => ({ role, message: { role, content } });

describe("one conversation per chat", () => {
  it("keeps the history and the summary of each chat apart", () => {
    const db = openDatabase(":memory:");
    const manager = new MessageRepo(db, USER_ID);
    const trainer = new MessageRepo(db, USER_ID, "trainer");
    manager.append([said("user", "al principal")]);
    trainer.append([said("user", "al entrenador"), said("assistant", "respuesta")]);
    trainer.saveSummary("resumen del entrenador", 2);

    expect(manager.unsummarized().map((m) => m.message.content)).toEqual(["al principal"]);
    expect(manager.getSummary()).toBeNull();
    expect(trainer.getSummary()?.text).toBe("resumen del entrenador");
    expect(trainer.unsummarized().map((m) => m.message.content)).toEqual(["respuesta"]);
    expect(new MessageRepo(db, USER_ID, "dietitian").unsummarized()).toEqual([]);
  });

  it("gives the last things said without the calls to tools", () => {
    const repo = new MessageRepo(openDatabase(":memory:"), USER_ID, "trainer");
    repo.append([
      said("user", "uno"),
      { role: "assistant", message: { role: "assistant", content: [{ type: "tool-call", toolCallId: "a", toolName: "log_workout", input: {} }] } },
      { role: "tool", message: { role: "tool", content: [{ type: "tool-result", toolCallId: "a", toolName: "log_workout", output: { type: "json", value: {} } }] } },
      { role: "assistant", message: { role: "assistant", content: [{ type: "text", text: "Apuntado." }] } },
    ]);
    expect(repo.recentTexts(5).map((m) => [m.role, m.text])).toEqual([["user", "uno"], ["assistant", "Apuntado."]]);
    expect(repo.recentTexts(1).map((m) => m.text)).toEqual(["Apuntado."]);
  });

  it("leaves out what was written next to a call to a tool, unless it is all there was", () => {
    const repo = new MessageRepo(openDatabase(":memory:"), USER_ID, "trainer");
    const calling = (text: string) => ({
      role: "assistant" as const,
      message: { role: "assistant" as const, content: [{ type: "text" as const, text }, { type: "tool-call" as const, toolCallId: "a", toolName: "x", input: {} }] },
    });
    repo.append([said("user", "uno"), calling("Voy a guardarla."), said("assistant", "Guardada.")]);
    repo.append([said("user", "dos"), calling("Hecho.")]);
    expect(repo.recentTexts(9).map((m) => m.text)).toEqual(["uno", "Guardada.", "dos", "Hecho."]);
  });

  it("the conversation there was becomes the manager's, and what was pending counts as seen there", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)");
    for (const m of MIGRATIONS.filter((m) => m.version < 24)) {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)").run(m.version, "2026-12-20T22:05:26.092Z");
    }
    const at = "2026-12-20T10:00:00.000Z";
    db.prepare("INSERT INTO messages (user_id, role, content, created_at) VALUES (?, 'user', ?, ?)").run(USER_ID, JSON.stringify({ role: "user", content: "hola" }), at);
    db.prepare("INSERT INTO conversation_summary (user_id, text, covers_up_to_id, updated_at) VALUES (?, 'lo de antes', 0, ?)").run(USER_ID, at);
    db.prepare("INSERT INTO plans (user_id, type, version, status, content, reason, created_at) VALUES (?, 'diet', 1, 'draft', '{}', 'x', ?)").run(USER_ID, at);
    db.prepare(
      `INSERT INTO goals (user_id, agent, phase_index, metric, start_value, target_value, unit, deadline, status, proposed_at)
       VALUES (?, 'manager', 0, 'weight', 80, 76, 'kg', '2027-02-26', 'proposed', ?)`,
    ).run(USER_ID, at);
    expect(migrate(db)).toEqual([24, 25]);
    expect(new ProposalsRepo(db, USER_ID).shown("goal", 1)).toEqual({ changedAt: at, chat: "manager", shownAt: at });
    expect(new MessageRepo(db, USER_ID).unsummarized()).toHaveLength(1);
    expect(new MessageRepo(db, USER_ID).getSummary()?.text).toBe("lo de antes");
    expect(new MessageRepo(db, USER_ID, "trainer").getSummary()).toBeNull();
    expect(new ProposalsRepo(db, USER_ID).shown("plan", 1)).toEqual({ changedAt: at, chat: "manager", shownAt: at });
  });
});

import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { DocumentsRepo } from "../../src/storage/repos/documents-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";

// Fictitious users.
const ANA = 111111111;
const LUIS = 333333333;
const AT = new Date("2026-01-15T12:00:00Z");

describe("DocumentsRepo", () => {
  it("records each PDF sent: type, plan, version, file name, why and when; never the file itself", () => {
    const db = openDatabase(":memory:");
    const plans = new PlansRepo(db, ANA);
    const { id, version } = plans.saveDraft("diet", { plan: {} }, "Primera");
    const documents = new DocumentsRepo(db, ANA);
    const recorded = documents.record({ type: "diet", planId: id, planVersion: version, fileName: "dieta-v1.pdf", trigger: "activation" }, AT);
    expect(recorded).toEqual({
      id: expect.any(Number),
      type: "diet",
      planId: id,
      planVersion: 1,
      fileName: "dieta-v1.pdf",
      trigger: "activation",
      createdAt: "2026-01-15T12:00:00.000Z",
    });
    expect(documents.list()).toEqual([recorded]);
    const columns = db.prepare("PRAGMA table_info(documents)").all().map((c) => String(c.name));
    expect(columns).toContain("user_id");
    expect(columns.some((c) => /content|data|blob/.test(c))).toBe(false);
  });

  it("lists the newest first and keeps each user's documents apart", () => {
    const db = openDatabase(":memory:");
    const plan = new PlansRepo(db, ANA).saveDraft("training", { plan: {} }, "Rutina");
    const ana = new DocumentsRepo(db, ANA);
    ana.record({ type: "training", planId: plan.id, planVersion: 1, fileName: "rutina-v1.pdf", trigger: "activation" }, AT);
    ana.record({ type: "training", planId: plan.id, planVersion: 1, fileName: "rutina-v1.pdf", trigger: "command" }, new Date("2026-01-16T08:00:00Z"));
    expect(ana.list().map((d) => d.trigger)).toEqual(["command", "activation"]);
    expect(new DocumentsRepo(db, LUIS).list()).toEqual([]);
  });
});

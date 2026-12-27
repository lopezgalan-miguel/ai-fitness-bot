import { beforeEach, describe, expect, it } from "vitest";
import { createEmailer, EMAIL_PARTS, type EmailMessage } from "../../src/email/service.ts";
import { createLogger } from "../../src/logger.ts";
import type { PdfService } from "../../src/pdf/service.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { BODY_PAUSE_SETTING } from "../../src/progress/record.ts";

const NOW = new Date("2026-01-15T12:00:00Z");
const pdf = (name: string) => ({ name, content: new Uint8Array([0x25, 0x50]) });

let sent: EmailMessage[];
let lines: string[];
let failure: Error | null;
let settings: SettingsRepo;
let pdfs: PdfService;
let ranges: unknown[];

beforeEach(() => {
  sent = [];
  lines = [];
  ranges = [];
  failure = null;
  settings = new SettingsRepo(openDatabase(":memory:"), 1);
  const plan = (id: number, type: "diet" | "training") => ({ id, type, version: 1 }) as ReturnType<PdfService["activePlans"]>[number];
  pdfs = {
    activePlans: () => [plan(1, "diet"), plan(2, "training")],
    forPlan: async (id) => ({ ...pdf(id === 1 ? "dieta-v1.pdf" : "rutina-v1.pdf"), type: id === 1 ? "diet" : "training", planId: id, version: 1 }),
    periodReports: async (range) => (ranges.push(range), { text: "Resumen", documents: [pdf("comidas.pdf"), pdf("entrenos.pdf")] }),
    bodyReport: async (options) => (expect(options).toEqual({ fullHistory: true }), pdf("cuerpo.pdf")),
  };
});
const emailer = () =>
  createEmailer({
    pdfs, settings, timezone: "Europe/Madrid", now: () => NOW, logger: createLogger("debug", (line) => lines.push(line)),
    deliver: async (message) => {
      if (failure !== null) throw failure;
      sent.push(message);
    },
  });

describe("emailer", () => {
  it("sends everything in one email, with the history of the last three months unless told otherwise", async () => {
    expect(await emailer().send({ parts: [...EMAIL_PARTS] })).toEqual({ ok: true, sent: ["la dieta", "la rutina", "los informes de comidas y entrenos", "el informe corporal"], missing: [] });
    expect(sent).toHaveLength(1);
    expect(sent[0]!.attachments.map((a) => a.name)).toEqual(["dieta-v1.pdf", "rutina-v1.pdf", "comidas.pdf", "entrenos.pdf", "cuerpo.pdf"]);
    expect(ranges).toEqual([{ from: "2025-10-16", to: "2026-01-15" }]);
  });

  it("sends only what is asked for", async () => {
    await emailer().send({ parts: ["history"], range: { from: "2026-01-01", to: "2026-01-07" } });
    expect(sent[0]!.attachments.map((a) => a.name)).toEqual(["comidas.pdf", "entrenos.pdf"]);
    expect(ranges).toEqual([{ from: "2026-01-01", to: "2026-01-07" }]);
  });

  it("says what there is not, or could not be prepared, and sends the rest", async () => {
    pdfs.activePlans = () => [];
    pdfs.bodyReport = async () => { throw new Error("x"); };
    const result = await emailer().send({ parts: [...EMAIL_PARTS] });
    expect(result).toMatchObject({ ok: true, sent: ["los informes de comidas y entrenos"] });
    expect(result.ok && result.missing).toEqual(["la dieta: no tienes ninguna activa", "la rutina: no tienes ninguna activa", "el informe corporal: no se ha podido preparar"]);
  });

  it("sends no email with nothing to attach", async () => {
    pdfs.activePlans = () => [];
    expect(await emailer().send({ parts: ["diet"] })).toMatchObject({ ok: false, error: expect.stringContaining("la dieta") });
    expect(sent).toEqual([]);
  });

  it("leaves the body report out while it is paused for the user's health", async () => {
    settings.set(BODY_PAUSE_SETTING, NOW.toISOString());
    expect(await emailer().send({ parts: ["body"] })).toMatchObject({ ok: false, error: expect.stringContaining("en pausa") });
    expect(sent).toEqual([]);
  });

  it("explains a rejected password apart from any other failure, and never logs the server's words", async () => {
    failure = Object.assign(new Error("persona@example.org rejected"), { code: "EAUTH" });
    expect(await emailer().send({ parts: ["diet"] })).toMatchObject({ ok: false, error: expect.stringContaining("GMAIL_APP_PASSWORD") });
    failure = Object.assign(new Error("x"), { code: "ETIMEDOUT" });
    expect(await emailer().send({ parts: ["diet"] })).toMatchObject({ ok: false, error: expect.not.stringContaining("GMAIL") });
    expect(lines.join("")).toContain("EAUTH");
    expect(lines.join("")).not.toContain("persona@example.org");
  });
});

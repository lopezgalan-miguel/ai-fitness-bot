import { beforeEach, describe, expect, it } from "vitest";
import type { Emailer } from "../../../email/service.ts";
import { createLogger } from "../../../logger.ts";
import { createEmailTurn, type EmailToolDeps } from "../tools/email.ts";

let deps: EmailToolDeps;
let requests: Parameters<Emailer["send"]>[0][];
beforeEach(() => {
  requests = [];
  deps = {
    emailer: { send: async (request) => (requests.push(request), { ok: true, sent: ["la dieta"], missing: [] }) },
    timezone: "Europe/Madrid",
    logger: createLogger("error", () => {}),
    turnStartedAt: new Date("2026-01-15T21:00:00Z"),
  };
});

describe("send_email", () => {
  it("sends what the user asks for and tells the manager the result", async () => {
    expect(await createEmailTurn(deps)({ parts: ["diet", "diet"] })).toEqual({ ok: true, sent: ["la dieta"], missing: [] });
    expect(requests).toEqual([{ parts: ["diet"] }]);
  });

  it("takes the dates of the history", async () => {
    await createEmailTurn(deps)({ parts: ["history"], from: "2026-01-01", to: "2026-01-10" });
    expect(requests[0]).toEqual({ parts: ["history"], range: { from: "2026-01-01", to: "2026-01-10" } });
  });

  it("sends one email per message of the user, and lets a failed one be tried again", async () => {
    const send = createEmailTurn(deps);
    await send({ parts: ["diet"] });
    expect(await send({ parts: ["diet"] })).toMatchObject({ ok: false });
    expect(requests).toHaveLength(1);
    deps.emailer = { send: async (request) => (requests.push(request), { ok: false, error: "x" }) };
    const failing = createEmailTurn(deps);
    await failing({ parts: ["diet"] });
    await failing({ parts: ["diet"] });
    expect(requests).toHaveLength(3);
  });

  it("refuses wrong dates, nothing to send, or an address", async () => {
    const send = createEmailTurn(deps);
    for (const input of [
      { parts: [] }, { parts: ["otra"] }, { parts: ["history"], from: "2026-01-01" }, { parts: ["history"], from: "2026-01-10", to: "2026-01-20" },
      { parts: ["history"], from: "2025-01-01", to: "2026-01-01" }, { parts: ["diet"], to_address: "otra@example.org" },
    ]) {
      expect(await send(input)).toMatchObject({ ok: false });
    }
    expect(requests).toEqual([]);
  });

  it("says it is not set up without an account", async () => {
    expect(await createEmailTurn({ ...deps, emailer: null })({ parts: ["diet"] })).toMatchObject({ ok: false, error: expect.stringContaining("GMAIL_USER") });
  });
});

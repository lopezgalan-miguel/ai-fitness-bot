import { describe, expect, it } from "vitest";
import { createGmailDelivery } from "../../src/email/gmail.ts";

describe("Gmail delivery", () => {
  it("logs in over mandatory TLS and writes only to the configured address", async () => {
    const options: unknown[] = [];
    const mails: unknown[] = [];
    const deliver = createGmailDelivery({ user: "bot@example.org", appPassword: "abcdefghijklmnop", to: "persona@example.org" }, (o) => {
      options.push(o);
      return { sendMail: async (mail) => void mails.push(mail) };
    });
    await deliver({ subject: "Asunto", text: "Hola", attachments: [{ name: "dieta.pdf", content: new Uint8Array([1, 2]) }] });
    expect(options[0]).toMatchObject({
      host: "smtp.gmail.com", port: 587, secure: false, requireTLS: true, auth: { user: "bot@example.org", pass: "abcdefghijklmnop" },
      disableFileAccess: true, disableUrlAccess: true,
    });
    expect(mails).toEqual([
      { from: "bot@example.org", to: "persona@example.org", subject: "Asunto", text: "Hola", attachments: [{ filename: "dieta.pdf", content: Buffer.from([1, 2]), contentType: "application/pdf" }] },
    ]);
  });
});

import { createTransport } from "nodemailer";
import type { EmailMessage } from "./service.ts";

export type GmailConfig = { user: string; appPassword: string; to: string };

type Mail = {
  from: string;
  to: string;
  subject: string;
  text: string;
  attachments: { filename: string; content: Buffer; contentType: string }[];
};
type Transport = { sendMail(mail: Mail): Promise<unknown> };

const optionsFor = ({ user, appPassword }: GmailConfig) => ({
  host: "smtp.gmail.com",
  // 587, not 465: some VPS providers block the other mail ports.
  port: 587,
  secure: false,
  requireTLS: true,
  auth: { user, pass: appPassword },
  // The turns wait in a queue behind this: it cannot hang for the default ten minutes.
  connectionTimeout: 15_000,
  greetingTimeout: 15_000,
  socketTimeout: 30_000,
  disableFileAccess: true,
  disableUrlAccess: true,
});

/** Writes from the user's own Gmail, with an app password, and only to the address in the configuration. */
export function createGmailDelivery(
  config: GmailConfig,
  connect: (options: ReturnType<typeof optionsFor>) => Transport = (options) => createTransport(options),
): (message: EmailMessage) => Promise<void> {
  const transport = connect(optionsFor(config));
  return async ({ subject, text, attachments }) => {
    await transport.sendMail({
      from: config.user,
      to: config.to,
      subject,
      text,
      attachments: attachments.map(({ name, content }) => ({ filename: name, content: Buffer.from(content), contentType: "application/pdf" })),
    });
  };
}

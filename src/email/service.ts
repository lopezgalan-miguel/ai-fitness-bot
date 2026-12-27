import type { DateRange } from "../domain/checkin.ts";
import { localIsoDate } from "../domain/dates.ts";
import { shiftDate } from "../domain/schedule.ts";
import type { Logger } from "../logger.ts";
import { formatList, formatLocalDate } from "../pdf/document.ts";
import type { PdfService } from "../pdf/service.ts";
import { BODY_PAUSE_SETTING } from "../progress/record.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";

export const EMAIL_PARTS = ["diet", "routine", "history", "body"] as const;
export type EmailPart = (typeof EMAIL_PARTS)[number];

const PART_ES: Record<EmailPart, string> = {
  diet: "la dieta",
  routine: "la rutina",
  history: "los informes de comidas y entrenos",
  body: "el informe corporal",
};

/** Three months: enough to see the loads improve, and a PDF that can still be read. */
export const EMAIL_HISTORY_DAYS = 92;

type Attachment = { name: string; content: Uint8Array };
export type EmailMessage = { subject: string; text: string; attachments: Attachment[] };
/** Without `range`, the history is that of the last EMAIL_HISTORY_DAYS. */
export type EmailRequest = { parts: EmailPart[]; range?: DateRange };
/** `missing`: what was asked for and did not go, each with its reason. */
export type EmailResult = { ok: true; sent: string[]; missing: string[] } | { ok: false; error: string };
export type Emailer = { send(request: EmailRequest): Promise<EmailResult> };

export type EmailerDeps = {
  pdfs: PdfService;
  settings: SettingsRepo;
  /** Sends to the user's own address, fixed in the configuration. */
  deliver: (message: EmailMessage) => Promise<void>;
  timezone: string;
  now?: () => Date;
  logger: Logger;
};

/** The user's plans and progress by email, only when the user asks: the same PDFs as in the chat, by code. */
export function createEmailer({ pdfs, settings, deliver, timezone, now = () => new Date(), logger }: EmailerDeps): Emailer {
  /** The PDFs of a part, or why there are none. */
  async function attachmentsOf(part: EmailPart, range: DateRange): Promise<Attachment[] | string> {
    if (part === "diet" || part === "routine") {
      const plan = pdfs.activePlans().find(({ type }) => type === (part === "diet" ? "diet" : "training"));
      return plan === undefined ? "no tienes ninguna activa" : [await pdfs.forPlan(plan.id, "command")];
    }
    if (part === "history") {
      const { documents } = await pdfs.periodReports(range);
      return documents.length === 0 ? "no hay nada apuntado en esas fechas" : documents;
    }
    if (settings.get(BODY_PAUSE_SETTING) !== null) return "está en pausa por tu salud";
    const report = await pdfs.bodyReport({ fullHistory: true });
    return report === null ? "faltan datos en tu perfil (sexo, fecha de nacimiento, altura o peso)" : [report];
  }

  return {
    async send({ parts, range }) {
      const today = localIsoDate(now(), timezone);
      const dates = range ?? { from: shiftDate(today, 1 - EMAIL_HISTORY_DAYS), to: today };
      const attachments: Attachment[] = [];
      const sent: string[] = [];
      const missing: string[] = [];
      for (const part of parts) {
        let found: Attachment[] | string;
        try {
          found = await attachmentsOf(part, dates);
        } catch (error) {
          logger.error("pdf_failed", { trigger: "email", part, error: error instanceof Error ? error.name : typeof error });
          found = "no se ha podido preparar";
        }
        if (typeof found === "string") missing.push(`${PART_ES[part]}: ${found}`);
        else {
          attachments.push(...found);
          sent.push(PART_ES[part]);
        }
      }
      if (attachments.length === 0) return { ok: false, error: `No hay nada que enviar. Falta ${missing.join("; ")}.` };
      try {
        await deliver({
          subject: `Tu plan y tu progreso, ${formatLocalDate(today)}`,
          text: `Te envío, como me has pedido, ${formatList(sent)}.\n\nSon datos personales: piénsalo antes de reenviar este correo.\n`,
          attachments,
        });
      } catch (error) {
        // Only the code: the server's message can carry the address.
        const code = String((error as { code?: unknown }).code ?? "unknown");
        logger.error("email_failed", { code });
        return {
          ok: false,
          error:
            code === "EAUTH"
              ? "Gmail ha rechazado el acceso: hay que revisar GMAIL_USER y GMAIL_APP_PASSWORD. Al cambiar la contraseña de Google, la de aplicación deja de valer."
              : "No se ha podido enviar el correo; puedes volver a pedirlo en un rato.",
        };
      }
      logger.info("email_sent", { parts, attachments: attachments.length, missing: missing.length });
      return { ok: true, sent, missing };
    },
  };
}

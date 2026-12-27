import { tool } from "ai";
import { z } from "zod";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { shiftDate } from "../../../domain/schedule.ts";
import { EMAIL_HISTORY_DAYS, EMAIL_PARTS, type Emailer, type EmailResult } from "../../../email/service.ts";
import type { Logger } from "../../../logger.ts";

export type EmailToolDeps = {
  /** null: no account configured. */
  emailer: Emailer | null;
  timezone: string;
  logger: Logger;
  turnStartedAt: Date;
};

export const EMAIL_OFF = "El correo no está configurado: faltan GMAIL_USER y GMAIL_APP_PASSWORD en el servidor.";

/** Strict: an address the model may have been given is an error, not something to ignore in silence. */
const inputSchema = z.strictObject({
  parts: z.array(z.enum(EMAIL_PARTS)).min(1),
  from: existingIsoDate.optional(),
  to: existingIsoDate.optional(),
});

/** One email per turn at most: a model that repeats the call does not repeat the email. */
export function createEmailTurn(deps: EmailToolDeps): (input: unknown) => Promise<EmailResult> {
  let sent = false;
  const run = async (input: unknown): Promise<EmailResult> => {
    const no = (error: string) => ({ ok: false as const, error });
    if (deps.emailer === null) return no(EMAIL_OFF);
    if (sent) return no("Ya has enviado un correo en este mensaje.");
    const parsed = inputSchema.safeParse(input);
    if (!parsed.success) return no(`Datos no válidos: usa parts (${EMAIL_PARTS.join(", ")}) y, si acaso, from y to (AAAA-MM-DD). La dirección es fija.`);
    const { from, to } = parsed.data;
    const parts = [...new Set(parsed.data.parts)];
    if ((from === undefined) !== (to === undefined)) return no("Indica las dos fechas, from y to, o ninguna.");
    if (from !== undefined && to !== undefined) {
      if (to > localIsoDate(deps.turnStartedAt, deps.timezone) || from > to) return no("Las fechas van de la más antigua a la más reciente, hasta hoy.");
      if (from < shiftDate(to, 1 - EMAIL_HISTORY_DAYS)) return no(`El historial abarca como mucho ${EMAIL_HISTORY_DAYS} días.`);
    }
    const result = await deps.emailer.send({ parts, ...(from === undefined || to === undefined ? {} : { range: { from, to } }) });
    sent = result.ok;
    return result;
  };
  return async (input) => {
    const result = await run(input);
    deps.logger.info("tool_called", { tool: "send_email", ok: result.ok });
    return result;
  };
}

export const emailTools = (deps: EmailToolDeps) => ({
  send_email: tool({
    description:
      "Envía ahora un correo al usuario, a su dirección ya configurada, con los PDF que pida: diet (dieta activa), routine (rutina activa), " +
      "history (comidas y entrenos, con la evolución de las cargas) y body (informe corporal con todo su historial de peso y medidas). " +
      "Solo si pide que se lo mandes por correo. from y to (AAAA-MM-DD) son las fechas de history; sin ellas, los tres últimos meses.",
    inputSchema: z.object({ parts: z.array(z.enum(EMAIL_PARTS)), from: z.string().optional(), to: z.string().optional() }),
    execute: createEmailTurn(deps),
  }),
});

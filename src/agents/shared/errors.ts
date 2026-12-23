import { APICallError, RetryError } from "ai";
import { SpendLimitError } from "./spend.ts";

export const CREDIT_EXHAUSTED_REPLY =
  "Se ha agotado el crédito del modelo de lenguaje de este mes. No podré responder hasta que se renueve; tus datos están guardados.";

export const GENERIC_ERROR_REPLY =
  "Ha habido un error y no he podido responder. Inténtalo de nuevo en un momento.";

export function isCreditExhausted(error: unknown): boolean {
  if (RetryError.isInstance(error)) return isCreditExhausted(error.lastError);
  if (!APICallError.isInstance(error)) return false;
  if (error.statusCode === 402) return true;
  return /credit balance is too low/i.test(`${error.responseBody ?? ""} ${error.message}`);
}

const STILL_WORKS = "Mientras tanto funcionan /hoy, /entreno, /pdf, /recordatorios, /exportar y tus avisos.";

function limitReply({ kind, limit }: SpendLimitError): string {
  return kind === "daily"
    ? `He llegado al tope de ${limit} llamadas al modelo de hoy y no puedo responder hasta medianoche. ${STILL_WORKS} El tope se cambia con DAILY_CALL_LIMIT.`
    : "Esta petición estaba gastando demasiado y la he parado. Prueba a pedírmelo en partes más pequeñas.";
}

/** The short notice the user sees for a failed turn; the details go only to the log. */
export function userFacingError(error: unknown): string {
  if (error instanceof SpendLimitError) return limitReply(error);
  return isCreditExhausted(error) ? CREDIT_EXHAUSTED_REPLY : GENERIC_ERROR_REPLY;
}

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

/** The limit behind a failure: reached on a retry, the SDK wraps it in its own error. */
export function spendLimitOf(error: unknown): SpendLimitError | null {
  if (error instanceof SpendLimitError) return error;
  return RetryError.isInstance(error) ? spendLimitOf(error.lastError) : null;
}

const STILL_WORKS = "Mientras tanto funcionan /hoy, /entreno, /pdf, /informe, /cuerpo, /meta, /recordatorios, /correo, /exportar y tus avisos.";

function limitReply({ kind, limit }: SpendLimitError, stillWorks: string): string {
  return kind === "daily"
    ? `He llegado al tope de ${limit} llamadas al modelo de hoy y no puedo responder hasta medianoche. ${stillWorks} Si me estabas contando algo, repítemelo entonces: puede no haber quedado guardado. El tope se cambia con DAILY_CALL_LIMIT.`
    : "Esta petición estaba gastando demasiado y la he parado. Prueba a pedírmelo en partes más pequeñas.";
}

/** The short notice the user sees for a failed turn; the details go only to the log. `stillWorks`: what answers without a model in that chat. */
export function userFacingError(error: unknown, stillWorks: string = STILL_WORKS): string {
  const limit = spendLimitOf(error);
  if (limit !== null) return limitReply(limit, stillWorks);
  return isCreditExhausted(error) ? CREDIT_EXHAUSTED_REPLY : GENERIC_ERROR_REPLY;
}

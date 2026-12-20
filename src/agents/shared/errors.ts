import { APICallError, RetryError } from "ai";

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

/** The short notice the user sees for a failed turn; the details go only to the log. */
export function userFacingError(error: unknown): string {
  return isCreditExhausted(error) ? CREDIT_EXHAUSTED_REPLY : GENERIC_ERROR_REPLY;
}

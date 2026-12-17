/** True when `timezone` is an IANA zone the runtime knows, such as "Europe/Madrid". */
export function isValidTimezone(timezone: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * Makes the process's local time follow `timezone`. Needed because an empty `TZ=`
 * in `.env` reaches Node as UTC, whatever the configuration's default says.
 */
export function applyProcessTimezone(timezone: string): void {
  process.env.TZ = timezone;
}

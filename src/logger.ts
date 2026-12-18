import type { LogLevel } from "./config.ts";

export type LogFields = Record<string, unknown>;

export type Logger = {
  debug(msg: string, fields?: LogFields): void;
  info(msg: string, fields?: LogFields): void;
  warn(msg: string, fields?: LogFields): void;
  error(msg: string, fields?: LogFields): void;
};

const SEVERITY: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

/**
 * Minimal structured logger: one JSON object per line, timestamps in UTC.
 * Callers must never pass message contents or profile data as fields.
 */
export function createLogger(
  level: LogLevel,
  write: (line: string) => void = (line) => process.stdout.write(line),
  now: () => Date = () => new Date(),
): Logger {
  const log = (lineLevel: LogLevel) => (msg: string, fields: LogFields = {}) => {
    if (SEVERITY[lineLevel] < SEVERITY[level]) return;
    const entry = { ...fields, time: now().toISOString(), level: lineLevel, msg };
    write(`${JSON.stringify(entry)}\n`);
  };
  return { debug: log("debug"), info: log("info"), warn: log("warn"), error: log("error") };
}

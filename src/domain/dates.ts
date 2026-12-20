import { z } from "zod";

/** A calendar date as AAAA-MM-DD that actually exists (2026-02-30 does not). */
export const existingIsoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Usa el formato AAAA-MM-DD")
  .refine((value) => {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
  }, "Fecha inexistente");

/** The calendar date (AAAA-MM-DD) of an instant in a time zone, e.g. Europe/Madrid. */
export function localIsoDate(date: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(date);
}

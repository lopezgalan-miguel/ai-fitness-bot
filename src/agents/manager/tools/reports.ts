import { tool } from "ai";
import { z } from "zod";
import type { DateRange } from "../../../domain/checkin.ts";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { monthToDate, rangeName } from "../../../domain/period-report.ts";
import { shiftDate } from "../../../domain/schedule.ts";
import type { Logger } from "../../../logger.ts";
import type { DayMarksRepo } from "../../../storage/repos/day-marks-repo.ts";
import type { ToolResult } from "../../shared/types.ts";

export type ReportToolDeps = { marks: DayMarksRepo; timezone: string; logger: Logger; turnStartedAt: Date };

/** A quarter: enough for any question, and a PDF that can still be read. */
const MAX_REPORT_DAYS = 92;

function done<T extends object>(deps: ReportToolDeps, name: string, result: ToolResult<T>): ToolResult<T> {
  deps.logger.info("tool_called", { tool: name, ok: result.ok });
  return result;
}

/** Notes, or takes back, what the user says of a day: that they did not train, or that no more meals are coming. */
export function markDay(deps: ReportToolDeps, input: unknown): ToolResult<{ date: string }> {
  const no = (error: string) => done(deps, "mark_day", { ok: false as const, error });
  const parsed = z.object({ date: existingIsoDate.optional(), noTraining: z.boolean().optional(), mealsClosed: z.boolean().optional() }).safeParse(input);
  if (!parsed.success) return no("Datos no válidos: usa date (AAAA-MM-DD), noTraining y mealsClosed.");
  const { noTraining, mealsClosed } = parsed.data;
  if (noTraining === undefined && mealsClosed === undefined) return no("Indica noTraining, mealsClosed o los dos.");
  const today = localIsoDate(deps.turnStartedAt, deps.timezone);
  const date = parsed.data.date ?? today;
  if (date > today) return no("Ese día aún no ha llegado.");
  for (const [kind, value] of [["no_training", noTraining], ["meals_closed", mealsClosed]] as const) {
    if (value === true) deps.marks.set(date, kind, deps.turnStartedAt);
    if (value === false) deps.marks.clear(date, kind);
  }
  return done(deps, "mark_day", { ok: true, date });
}

/** `periodReport` makes the code attach the PDFs to the reply. */
export function sendReport(deps: ReportToolDeps, input: unknown): ToolResult<{ periodReport: DateRange; period: string }> {
  const no = (error: string) => done(deps, "send_report", { ok: false as const, error });
  const parsed = z.object({ from: existingIsoDate.optional(), to: existingIsoDate.optional() }).safeParse(input);
  if (!parsed.success) return no("Fechas no válidas: usa AAAA-MM-DD.");
  const { from, to } = parsed.data;
  if ((from === undefined) !== (to === undefined)) return no("Indica las dos fechas, from y to, o ninguna.");
  const today = localIsoDate(deps.turnStartedAt, deps.timezone);
  const range = from === undefined || to === undefined ? monthToDate(today) : { from, to };
  if (range.to > today || range.from > range.to) return no("Las fechas van de la más antigua a la más reciente, hasta hoy.");
  if (range.from < shiftDate(range.to, 1 - MAX_REPORT_DAYS)) return no(`Un informe abarca como mucho ${MAX_REPORT_DAYS} días.`);
  return done(deps, "send_report", { ok: true, periodReport: range, period: rangeName(range) });
}

export const reportTools = (deps: ReportToolDeps) => ({
  mark_day: tool({
    description:
      "Apunta que el usuario no ha entrenado un día (noTraining) o que no va a apuntar más comidas de ese día (mealsClosed), solo si lo dice. " +
      "Deja de preguntárselo y sale así en el informe. Con false, lo deshace.",
    inputSchema: z.object({
      date: z.string().optional().describe("AAAA-MM-DD; sin él, hoy"),
      noTraining: z.boolean().optional(),
      mealsClosed: z.boolean().optional(),
    }),
    execute: async (input) => markDay(deps, input),
  }),
  send_report: tool({
    description:
      "Envía con esta respuesta los informes en PDF de comidas y de entrenos, con su resumen, cuando el usuario los pide. Sin fechas, lo que va de mes; " +
      "con from y to (AAAA-MM-DD), esos días. No es el informe corporal.",
    inputSchema: z.object({ from: z.string().optional(), to: z.string().optional() }),
    execute: async (input) => sendReport(deps, input),
  }),
});

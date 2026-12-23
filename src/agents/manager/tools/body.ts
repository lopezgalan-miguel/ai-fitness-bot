import { tool } from "ai";
import { z } from "zod";
import { currentBody, measurementSchema, missingForReport } from "../../../domain/body.ts";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import { mergeProfile } from "../../../domain/profile.ts";
import type { Logger } from "../../../logger.ts";
import { evolutionLines, fullHistory } from "../../../progress/evolution.ts";
import type { ProgressSource } from "../../../progress/progress-source.ts";
import type { MeasurementsRepo } from "../../../storage/repos/measurements-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";

export type BodyToolDeps = {
  profiles: ProfileRepo;
  measurements: MeasurementsRepo;
  progress: ProgressSource;
  timezone: string;
  logger: Logger;
  turnStartedAt: Date;
};

const NAMES = { sex: "sexo", birthDate: "fecha de nacimiento", heightCm: "altura", weightKg: "peso" } as const;

/** `report: true` makes the code attach the PDF to the reply. The log never carries the figures. */
export async function saveBodyMeasurements(deps: BodyToolDeps, input: { date?: string | undefined } & Record<string, unknown>) {
  const name = "save_body_measurements";
  const no = (error: string) => {
    deps.logger.info("tool_called", { tool: name, ok: false });
    return { ok: false as const, error };
  };
  try {
    const { date: given, ...measures } = input;
    const today = localIsoDate(deps.turnStartedAt, deps.timezone);
    const date = existingIsoDate.safeParse(given ?? today);
    if (!date.success) return no("Fecha no válida: usa AAAA-MM-DD.");
    if (date.data > today) return no("La fecha de las medidas no puede ser futura.");
    const parsed = measurementSchema.safeParse(measures);
    if (!parsed.success) {
      return no(`Medidas no válidas. ${parsed.error.issues.map((i) => `${i.path.join(".") || "medidas"}: ${i.message}`).join("; ")}`);
    }
    deps.measurements.save(date.data, parsed.data, deps.turnStartedAt);
    const { weightKg, bodyFatPct } = parsed.data;
    if (date.data === today && (weightKg !== undefined || bodyFatPct !== undefined)) {
      deps.profiles.save(
        mergeProfile(deps.profiles.get(), { ...(weightKg === undefined ? {} : { weightKg }), ...(bodyFatPct === undefined ? {} : { bodyFatPct }) }),
      );
    }
    const profile = deps.profiles.get();
    const missing = missingForReport(profile);
    const current = currentBody(profile, deps.measurements.list(), today);
    const evolution = evolutionLines(await fullHistory(deps.progress, deps.turnStartedAt));
    deps.logger.info("tool_called", { tool: name, ok: true });
    return { ok: true as const, date: date.data, report: current !== null, metrics: current?.metrics ?? null, evolution, ...(missing.length === 0 ? {} : { missing }) };
  } catch (error) {
    deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
    return { ok: false as const, error: "No se pudieron guardar las medidas." };
  }
}

export function sendBodyReport(deps: BodyToolDeps) {
  const missing = missingForReport(deps.profiles.get());
  deps.logger.info("tool_called", { tool: "send_body_report", ok: missing.length === 0 });
  if (missing.length > 0) return { ok: false as const, error: `Falta en el perfil: ${missing.map((field) => NAMES[field]).join(", ")}.` };
  return { ok: true as const, report: true };
}

// The input schema is loose on purpose: the real validation, in Spanish, is inside the function.
export const bodyTools = (deps: BodyToolDeps) => ({
  save_body_measurements: tool({
    description:
      "Guarda las medidas corporales que da el usuario y le envía su informe corporal en PDF con esta respuesta. Solo lo que ha dicho; si " +
      "repite un día, se completa o se corrige. Devuelve las métricas y la evolución, calculadas por código.",
    inputSchema: z.object({
      date: z.string().optional().describe("Día en que se midió, AAAA-MM-DD; sin él, hoy"),
      weightKg: z.number().optional(),
      waistCm: z.number().optional().describe("Cintura, en cm"),
      hipCm: z.number().optional().describe("Cadera, en cm"),
      bodyFatPct: z.number().optional().describe("% de grasa, solo si lo ha medido con un aparato o un profesional"),
    }),
    execute: async (input) => saveBodyMeasurements(deps, input),
  }),
  send_body_report: tool({
    description: "Envía con esta respuesta el informe corporal en PDF con los últimos datos, cuando el usuario lo pide sin dar medidas nuevas.",
    inputSchema: z.object({}),
    execute: async () => sendBodyReport(deps),
  }),
});

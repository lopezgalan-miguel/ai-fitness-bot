import { tool } from "ai";
import { z } from "zod";
import { currentBody, measurementSchema, missingForReport } from "../../../domain/body.ts";
import { existingIsoDate, localIsoDate } from "../../../domain/dates.ts";
import type { Logger } from "../../../logger.ts";
import { evolutionLines, fullHistory } from "../../../progress/evolution.ts";
import { BODY_PAUSE_SETTING, recordBody } from "../../../progress/record.ts";
import type { ProgressSource } from "../../../progress/progress-source.ts";
import type { MeasurementsRepo } from "../../../storage/repos/measurements-repo.ts";
import type { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import type { SettingsRepo } from "../../../storage/repos/settings-repo.ts";

export type BodyToolDeps = {
  profiles: ProfileRepo;
  measurements: MeasurementsRepo;
  progress: ProgressSource;
  settings: SettingsRepo;
  timezone: string;
  logger: Logger;
  turnStartedAt: Date;
};

const PAUSED = "Las medidas y el informe están en pausa por su salud: no los guardes ni los envíes. Explícaselo con cuidado.";
const NAMES = { sex: "sexo", birthDate: "fecha de nacimiento", heightCm: "altura", weightKg: "peso" } as const;

/** `report: true` makes the code attach the PDF to the reply. The log never carries the figures. */
export async function saveBodyMeasurements(deps: BodyToolDeps, input: { date?: string | undefined } & Record<string, unknown>) {
  const name = "save_body_measurements";
  const no = (error: string) => {
    deps.logger.info("tool_called", { tool: name, ok: false });
    return { ok: false as const, error };
  };
  try {
    if (deps.settings.get(BODY_PAUSE_SETTING) !== null) return no(PAUSED);
    const { date: given, ...measures } = input;
    const today = localIsoDate(deps.turnStartedAt, deps.timezone);
    const date = existingIsoDate.safeParse(given ?? today);
    if (!date.success) return no("Fecha no válida: usa AAAA-MM-DD.");
    if (date.data > today) return no("La fecha de las medidas no puede ser futura.");
    const parsed = measurementSchema.safeParse(measures);
    if (!parsed.success) {
      return no(`Medidas no válidas. ${parsed.error.issues.map((i) => `${i.path.join(".") || "medidas"}: ${i.message}`).join("; ")}`);
    }
    recordBody(deps, date.data, parsed.data, { today, now: deps.turnStartedAt });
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
  const paused = deps.settings.get(BODY_PAUSE_SETTING) !== null;
  const missing = missingForReport(deps.profiles.get());
  deps.logger.info("tool_called", { tool: "send_body_report", ok: !paused && missing.length === 0 });
  if (paused) return { ok: false as const, error: PAUSED };
  if (missing.length > 0) return { ok: false as const, error: `Falta en el perfil: ${missing.map((field) => NAMES[field]).join(", ")}.` };
  return { ok: true as const, report: true };
}

/** By code, so that /cuerpo respects it too: it does not go through the model. */
export function pauseBodyReport(deps: Pick<BodyToolDeps, "settings" | "logger" | "turnStartedAt">, { paused }: { paused: boolean }) {
  if (paused) deps.settings.set(BODY_PAUSE_SETTING, deps.turnStartedAt.toISOString());
  else deps.settings.delete(BODY_PAUSE_SETTING);
  deps.logger.info("tool_called", { tool: "pause_body_report", ok: true });
  return { ok: true as const, paused };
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
  pause_body_report: tool({
    description:
      "Pone en pausa las medidas y el informe corporal, también /cuerpo, con embarazo, posparto reciente o señales de un trastorno de la " +
      "conducta alimentaria. Con paused: false los reactiva, solo cuando esa situación ha terminado.",
    inputSchema: z.object({ paused: z.boolean() }),
    execute: async (input) => pauseBodyReport(deps, input),
  }),
});

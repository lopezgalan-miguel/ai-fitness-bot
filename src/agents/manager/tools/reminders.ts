import { tool } from "ai";
import { z } from "zod";
import { WEEKDAYS } from "../../../domain/profile.ts";
import { isQuiet, localTimeSchema, type QuietHours, type Schedule } from "../../../domain/schedule.ts";
import type { Logger } from "../../../logger.ts";
import { describeMoved, reminderView } from "../../../scheduler/describe.ts";
import { PAUSE_SETTING, QUIET_SETTING, quietHours } from "../../../scheduler/scheduler.ts";
import { DEFAULT_CHECKIN, REMINDER_TYPES, type RemindersRepo } from "../../../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../../../storage/repos/settings-repo.ts";
import type { ToolResult } from "../../shared/types.ts";

export type ReminderToolDeps = { reminders: RemindersRepo; settings: SettingsRepo; logger: Logger; timezone: string; turnStartedAt: Date };
type View = ReturnType<typeof reminderView>;

const MAX_REMINDERS = 20;

const reminderSchema = z
  .object({
    id: z.number().int().optional(),
    type: z.enum(REMINDER_TYPES),
    time: localTimeSchema,
    days: z.array(z.enum(WEEKDAYS)).min(1, "Indica al menos un día").optional(),
    text: z.string().trim().min(1).max(200).optional(),
    userAskedForThisTime: z.boolean().optional(),
  })
  .strict();

/** Runs a tool with its log line; a failure comes back as data. */
function run<T extends object>(deps: { logger: Logger }, name: string, action: () => ToolResult<T>): ToolResult<T> {
  try {
    const result = action();
    deps.logger.info("tool_called", { tool: name, ok: result.ok });
    return result;
  } catch (error) {
    deps.logger.error("tool_failed", { tool: name, detail: (error as Error).message });
    return { ok: false, error: "No se pudo completar la operación con los avisos." };
  }
}

const no = (error: string) => ({ ok: false as const, error });
const sameSchedule = (a: Schedule, b: Schedule) => a.time === b.time && a.days.length === b.days.length && a.days.every((day) => b.days.includes(day));

export function setReminder(deps: ReminderToolDeps, input: unknown): ToolResult<{ reminder: View }> {
  return run(deps, "set_reminder", () => {
    const parsed = reminderSchema.safeParse(input);
    if (!parsed.success) return no(`Aviso no válido. ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const { id, type, time, days, text, userAskedForThisTime = false } = parsed.data;
    const all = deps.reminders.list();
    // There is one check-in: setting it changes it.
    const existing = type === "checkin" ? all.find((r) => r.type === "checkin") : id === undefined ? undefined : all.find((r) => r.id === id);
    if (id !== undefined && existing?.id !== id) return no("No hay ningún aviso de ese tipo con ese id: míralos con list_reminders.");
    if (existing !== undefined && existing.type !== type) return no("Un aviso no cambia de tipo: borra ese y crea otro.");

    const chosen = days ?? existing?.schedule.days ?? (type === "checkin" ? DEFAULT_CHECKIN.days : [...WEEKDAYS]);
    const schedule: Schedule = { time, days: WEEKDAYS.filter((day) => chosen.includes(day)) };
    if (type === "checkin" && schedule.days.length !== 1) return no("El check-in es semanal: elige un solo día.");
    const quiet = quietHours(deps.settings);
    const inQuiet = isQuiet(time, quiet);
    if (inQuiet && !userAskedForThisTime) {
      return no(
        `Las ${time} caen en la franja de silencio (de ${quiet.from} a ${quiet.to}). Si el usuario ha pedido esa hora, repite con ` +
          "userAskedForThisTime: true; si la has elegido tú, propón otra.",
      );
    }
    const reminder = { type, schedule, text: type === "meal" ? (text ?? existing?.text ?? null) : null, ignoreQuiet: inQuiet };
    const target = existing ?? all.find((r) => r.type === type && sameSchedule(r.schedule, schedule));
    if (target === undefined) {
      if (all.length >= MAX_REMINDERS) return no(`Ya hay ${MAX_REMINDERS} avisos: borra alguno antes de crear otro.`);
      return { ok: true, reminder: reminderView(deps.reminders.save(reminder, deps.turnStartedAt)) };
    }
    deps.reminders.update(target.id, { ...reminder, text: reminder.text ?? target.text }, deps.turnStartedAt);
    return { ok: true, reminder: reminderView(deps.reminders.get(target.id) ?? target) };
  });
}

export function listReminders(deps: ReminderToolDeps): ToolResult<{
  reminders: View[];
  checkinMovedTo: string | null;
  paused: boolean;
  quietHours: QuietHours;
}> {
  return run(deps, "list_reminders", () => ({
    ok: true,
    reminders: deps.reminders.list().map(reminderView),
    checkinMovedTo: describeMoved(deps.settings, deps.turnStartedAt, deps.timezone),
    paused: deps.settings.get(PAUSE_SETTING) !== null,
    quietHours: quietHours(deps.settings),
  }));
}

export function deleteReminder(deps: ReminderToolDeps, input: { id?: unknown }): ToolResult<{ deleted: number }> {
  return run(deps, "delete_reminder", () => {
    const { id } = input;
    if (typeof id !== "number" || !deps.reminders.delete(id)) return no("No hay ningún aviso con ese id: míralos con list_reminders.");
    return { ok: true, deleted: id };
  });
}

export function setQuietHours(deps: ReminderToolDeps, input: { from?: unknown; to?: unknown }): ToolResult<{ quietHours: QuietHours; silenced: View[] }> {
  return run(deps, "set_quiet_hours", () => {
    const parsed = z.object({ from: localTimeSchema, to: localTimeSchema }).safeParse(input);
    if (!parsed.success) return no("Franja no válida: usa dos horas HH:MM, inicio y fin.");
    deps.settings.set(QUIET_SETTING, `${parsed.data.from}-${parsed.data.to}`);
    const silenced = deps.reminders.list().filter((r) => r.active && !r.ignoreQuiet && isQuiet(r.schedule.time, parsed.data));
    return { ok: true, quietHours: parsed.data, silenced: silenced.map(reminderView) };
  });
}

// The input schemas are loose on purpose: the real validation, in Spanish, is inside each function.
export const reminderTools = (deps: ReminderToolDeps) => ({
  set_reminder: tool({
    description:
      "Crea un aviso o cambia uno por su id, solo si el usuario lo pide. Tipos: workout (la sesión de hoy; no llega los días de " +
      "descanso ni si ya ha entrenado), meal (comer, con texto opcional), log (solo si falta algo por registrar) y checkin (el " +
      "check-in semanal, que ya existe: cambia su día y hora). Sin días, todos; para «los días de entreno» usa workout sin días.",
    inputSchema: z.object({
      id: z.number().optional().describe("Id del aviso que cambia; sin él, uno nuevo"),
      type: z.string().describe("workout, meal, log o checkin"),
      time: z.string().describe("Hora de Madrid, HH:MM"),
      days: z.array(z.string()).optional().describe("Días: mon, tue, wed, thu, fri, sat, sun"),
      text: z.string().optional().describe("Texto de un aviso de comida, si el usuario quiere uno propio"),
      userAskedForThisTime: z.boolean().optional().describe("true solo si el usuario ha dicho esa hora; permite avisar en la franja de silencio"),
    }),
    execute: async (input) => setReminder(deps, input),
  }),
  list_reminders: tool({
    description: "Lista los avisos con su id, si están en pausa y la franja de silencio.",
    inputSchema: z.object({}),
    execute: async () => listReminders(deps),
  }),
  delete_reminder: tool({
    description: "Quita un aviso por su id, solo si el usuario lo pide. El check-in queda desactivado; se reactiva con set_reminder.",
    inputSchema: z.object({ id: z.number() }),
    execute: async (input) => deleteReminder(deps, input),
  }),
  set_quiet_hours: tool({
    description: "Cambia la franja de silencio, solo si el usuario lo pide. Devuelve los avisos que dejarán de llegar por caer en ella: díselo.",
    inputSchema: z.object({ from: z.string().describe("Inicio, HH:MM"), to: z.string().describe("Fin, HH:MM") }),
    execute: async (input) => setQuietHours(deps, input),
  }),
});

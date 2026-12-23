import { tool } from "ai";
import { z } from "zod";
import { localIsoDate } from "../../../domain/dates.ts";
import { missingProfileFields } from "../../../domain/profile.ts";
import { instantOf, isQuiet, localTime, localTimeSchema, shiftDate } from "../../../domain/schedule.ts";
import { checkinMessage, dayName, UNFINISHED_CHECKIN, type JobDeps } from "../../../scheduler/jobs.ts";
import { replacedCheckin, saveMovedCheckin } from "../../../scheduler/moved-checkin.ts";
import { PAUSE_SETTING, quietHours } from "../../../scheduler/scheduler.ts";
import { openCheckin, type CheckinsRepo } from "../../../storage/repos/checkins-repo.ts";
import type { ToolResult } from "../../shared/types.ts";
import type { ReminderToolDeps } from "./reminders.ts";

export type MoveCheckinDeps = JobDeps & ReminderToolDeps & { checkins: CheckinsRepo };
type Moved = { opened: boolean; skipped: string | null; when?: string; message?: string };

const isDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && !Number.isNaN(Date.parse(`${date}T00:00:00Z`)) && shiftDate(date, 0) === date;
const moveSchema = z
  .object({
    date: z.string().refine(isDate, "Usa una fecha AAAA-MM-DD que exista").optional(),
    time: localTimeSchema.optional(),
    userAskedForThisTime: z.boolean().optional(),
  })
  .strict();

function move(deps: MoveCheckinDeps, input: unknown): ToolResult<Moved> {
  const no = (error: string) => ({ ok: false as const, error });
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return no(`Datos no válidos. ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  if (missingProfileFields(deps.profiles.get()).length > 0) return no("Antes del check-in hace falta el perfil completo: el usuario puede rellenarlo con /start.");
  const { reminders, settings, checkins, timezone, turnStartedAt: now } = deps;
  const today = localIsoDate(now, timezone);
  const weekly = reminders.list().find((reminder) => reminder.type === "checkin" && reminder.active);
  const { date, time, userAskedForThisTime = false } = parsed.data;

  if (date === undefined && time === undefined) {
    const current = openCheckin(checkins, today);
    const { text, checkin } = checkinMessage(deps, now);
    // One under way is the one to answer: it takes no other week's place.
    if (current !== null) return { ok: true, opened: true, skipped: null, message: current.status === "answered" ? UNFINISHED_CHECKIN.text : text };
    const skip = weekly === undefined ? null : replacedCheckin(weekly, settings, now, timezone).skip;
    checkins.open(checkin.date, checkin.week, now);
    if (skip !== null) saveMovedCheckin(settings, { skip, at: null, ignoreQuiet: false });
    return { ok: true, opened: true, skipped: skip === null ? null : dayName(skip), message: text };
  }

  if (weekly === undefined) return no("El check-in semanal está desactivado: reactívalo con set_reminder o hazlo ahora, sin fecha.");
  if (settings.get(PAUSE_SETTING) !== null) return no("Los avisos están en pausa y no llegaría: el usuario puede reactivarlos con /pausa.");
  const at = instantOf(date ?? today, time ?? weekly.schedule.time, timezone);
  const { skip, following } = replacedCheckin(weekly, settings, now, timezone);
  if (at.getTime() <= now.getTime()) return no("Ese momento ya ha pasado.");
  if (at.getTime() >= following.getTime()) return no(`Tiene que ser antes del check-in siguiente, el ${dayName(localIsoDate(following, timezone))}.`);
  const clock = localTime(at, timezone);
  const quiet = quietHours(settings);
  const inQuiet = isQuiet(clock, quiet);
  if (inQuiet && !userAskedForThisTime) {
    return no(
      `Las ${clock} caen en la franja de silencio (de ${quiet.from} a ${quiet.to}). Si el usuario ha pedido esa hora, repite con ` +
        "userAskedForThisTime: true; si no, propón otra.",
    );
  }
  saveMovedCheckin(settings, { skip, at: at.toISOString(), ignoreQuiet: inQuiet });
  return { ok: true, opened: false, when: `${dayName(localIsoDate(at, timezone))} a las ${clock}`, skipped: dayName(skip) };
}

export function moveCheckin(deps: MoveCheckinDeps, input: unknown): ToolResult<Moved> {
  try {
    const result = move(deps, input);
    deps.logger.info("tool_called", { tool: "move_checkin", ok: result.ok });
    return result;
  } catch (error) {
    deps.logger.error("tool_failed", { tool: "move_checkin", detail: (error as Error).message });
    return { ok: false, error: "No se pudo mover el check-in." };
  }
}

export const moveCheckinTool = (deps: MoveCheckinDeps) =>
  tool({
    description:
      "Adelanta o aplaza solo el próximo check-in semanal, si el usuario lo pide (por ejemplo, porque ese día no está en casa). Sin " +
      "fecha ni hora, lo abre ahora y devuelve en message las preguntas. Con fecha, llegará ese día. En los dos casos sustituye al " +
      "de la fecha que devuelve skipped; los siguientes no cambian. Para cambiar todas las semanas, usa set_reminder.",
    inputSchema: z.object({
      date: z.string().optional().describe("Día nuevo, AAAA-MM-DD; sin fecha ni hora, ahora"),
      time: z.string().optional().describe("Hora de Madrid, HH:MM; sin ella, la habitual"),
      userAskedForThisTime: z.boolean().optional().describe("true solo si el usuario ha dicho esa hora; permite avisar en la franja de silencio"),
    }),
    execute: async (input) => moveCheckin(deps, input),
  });

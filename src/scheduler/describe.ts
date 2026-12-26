import { DAY_ES } from "../domain/profile-form.ts";
import { localIsoDate } from "../domain/dates.ts";
import { localTime, type Schedule } from "../domain/schedule.ts";
import type { Reminder, RemindersRepo, ReminderType } from "../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";
import { dayName } from "./jobs.ts";
import { movedTo } from "./moved-checkin.ts";
import { PAUSE_SETTING, quietHours } from "./scheduler.ts";

const TITLES: Record<ReminderType, string> = { workout: "Entreno", meal: "Comida", log: "Registro pendiente", checkin: "Check-in semanal", report: "Informe de comidas y entrenos" };

/** "los lunes y jueves a las 7:30", "todos los días a las 14:00". */
export function describeSchedule({ time, days, monthDay }: Schedule): string {
  if (monthDay !== undefined) return `${monthDay === "last" ? "el último día" : `el día ${monthDay}`} de cada mes a las ${time}`;
  if (days.length === 7) return `todos los días a las ${time}`;
  const names = days.map((day) => (DAY_ES[day].endsWith("s") ? DAY_ES[day] : `${DAY_ES[day]}s`));
  return `los ${names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`} a las ${time}`;
}

/** An everyday workout reminder only arrives when there is something to train. */
const when = ({ type, schedule }: Pick<Reminder, "type" | "schedule">) =>
  type === "workout" && schedule.days.length === 7 ? `los días de entreno a las ${schedule.time}` : describeSchedule(schedule);

export const reminderView = ({ id, type, schedule, text, active }: Reminder) => ({
  id,
  type,
  when: when({ type, schedule }),
  ...(text === null ? {} : { text }),
  active,
});

/** "viernes 16 a las 18:00", if the user moved the next check-in and it is still to come. */
export function describeMoved(settings: SettingsRepo, now: Date, timeZone: string): string | null {
  const at = movedTo(settings, now);
  return at === null ? null : `${dayName(localIsoDate(at, timeZone))} a las ${localTime(at, timeZone)}`;
}

/** What /recordatorios answers, by code. */
export function remindersText(reminders: RemindersRepo, settings: SettingsRepo, now: Date, timeZone: string): string {
  const moved = describeMoved(settings, now, timeZone);
  const { from, to } = quietHours(settings);
  const active = reminders.list().filter((reminder) => reminder.active);
  const lines = active.map(({ type, schedule, text }) => `- ${TITLES[type]}: ${when({ type, schedule })}${text === null ? "" : ` («${text}»)`}${type === "checkin" && moved !== null ? `; el próximo, el ${moved}` : ""}.`);
  return [
    ...(settings.get(PAUSE_SETTING) === null ? [] : ["Los avisos están en pausa: escribe /pausa para reactivarlos.", ""]),
    ...(lines.length === 0 ? ["No tienes ningún aviso activo."] : ["Tus avisos:", ...lines]),
    "",
    `Silencio de ${from} a ${to}: a esas horas solo llegan los avisos que me pidas a una hora concreta.`,
    "Para crear, cambiar o quitar uno, dímelo («avísame a las 7:30 los días de entreno»).",
  ].join("\n");
}

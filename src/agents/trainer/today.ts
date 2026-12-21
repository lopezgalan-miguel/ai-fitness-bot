import { localIsoDate } from "../../domain/dates.ts";
import { WEEKDAYS } from "../../domain/profile.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import { cautionLabel, INTENSITY_LABELS, sessionForToday, type RoutineDay, type Weekday } from "../../domain/training.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { WorkoutsRepo } from "../../storage/repos/workouts-repo.ts";
import type { StoredRoutinePlan } from "./tools/index.ts";

export type TodayWorkoutDeps = { plans: PlansRepo; workouts: WorkoutsRepo; timezone: string; now: Date };

export const NO_ROUTINE_REPLY =
  "Todavía no tienes una rutina activa. Si quieres, pídeme que te prepare una y se la encargo al entrenador.";

/** The weekday of a local date (AAAA-MM-DD), as stored in the routine. */
function weekdayOf(date: string): Weekday {
  // getUTCDay: 0 is Sunday; WEEKDAYS starts on Monday.
  return WEEKDAYS[(new Date(`${date}T00:00:00Z`).getUTCDay() + 6) % 7] as Weekday;
}

/** The physio's caution of an exercise or activity, after its line. */
const cautionSuffix = (caution: string | undefined) => (caution === undefined ? "" : `. Cuidado: ${caution}`);

/** What follows the session when an exercise of it carries a caution of the physio. */
export const CAUTION_FOOTNOTE =
  "* El fisioterapeuta ha dejado un reparo en los ejercicios marcados: hazlos con cuidado y consulta a un profesional " +
  "sanitario si te molestan.";

function dayLines(day: RoutineDay): string[] {
  const lines = day.exercises.map((e) => {
    const reps = e.repMin === e.repMax ? `${e.repMin}` : `${e.repMin}–${e.repMax}`;
    const rir = e.rir === undefined ? "" : `, RIR ${e.rir}`;
    const notes = e.notes === undefined || e.notes === "" ? "" : ` (${e.notes})`;
    return `- ${cautionLabel(e.exercise, e.caution)}: ${e.sets} × ${reps} repeticiones${rir}${notes}${cautionSuffix(e.caution)}`;
  });
  if (day.activity !== undefined) {
    const { type, durationMin, intensity, caution } = day.activity;
    lines.push(`- ${cautionLabel(type, caution)}: ${durationMin} min, intensidad ${INTENSITY_LABELS[intensity]}${cautionSuffix(caution)}`);
  }
  return lines;
}

const hasCaution = (day: RoutineDay) => day.exercises.some((e) => e.caution !== undefined) || day.activity?.caution !== undefined;

/** The next day of a routine by weekdays after today, for a rest day. */
function nextByWeekday(days: RoutineDay[], today: Weekday): RoutineDay | null {
  const start = WEEKDAYS.indexOf(today);
  for (let offset = 1; offset <= 7; offset += 1) {
    const weekday = WEEKDAYS[(start + offset) % 7];
    const day = days.find((d) => d.weekday === weekday);
    if (day !== undefined) return day;
  }
  return null;
}

/**
 * What /entreno answers, computed by code without the model: today's session of the active routine
 * (by local weekday, or next in rotation after the last day logged), a rest day, or no routine.
 * Plain text: no Markdown.
 */
export function todayWorkout({ plans, workouts, timezone, now }: TodayWorkoutDeps): string {
  const active = plans.getActive("training");
  if (active === null) return NO_ROUTINE_REPLY;
  const { plan } = active.content as StoredRoutinePlan;
  const today = weekdayOf(localIsoDate(now, timezone));
  // The rotation follows the newest log with a routine day, strength session or activity.
  const lastDay = workouts.lastRoutineDay();
  const session = sessionForToday(plan, today, lastDay);
  if (session.day === null) {
    const next = nextByWeekday(plan.days, today);
    const nextLine = next?.weekday === undefined ? "" : ` La próxima sesión es el ${DAY_ES[next.weekday]}: ${next.name}.`;
    return `Hoy, ${DAY_ES[today]}, es día de descanso en tu rutina.${nextLine}`;
  }
  const heading =
    session.why === "weekday"
      ? `Hoy, ${DAY_ES[today]}, toca ${session.day.name}:`
      : lastDay === null
        ? `Hoy toca ${session.day.name}, el primer día de tu rutina:`
        : `Hoy toca ${session.day.name}, el siguiente día de tu rutina:`;
  return [
    heading,
    ...dayLines(session.day),
    ...(hasCaution(session.day) ? ["", CAUTION_FOOTNOTE] : []),
    "",
    "Cuando termines, cuéntame qué has hecho (por ejemplo, «press banca 4x8 con 80») y lo apunto.",
  ].join("\n");
}

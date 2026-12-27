import { localIsoDate } from "../../domain/dates.ts";
import { WEEKDAYS } from "../../domain/profile.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import { weekdayOf } from "../../domain/schedule.ts";
import { cautionLabel, INTENSITY_LABELS, repsText, sessionForToday, type RoutineDay, type Weekday } from "../../domain/training.ts";
import type { PlansRepo } from "../../storage/repos/plans-repo.ts";
import type { WorkoutsRepo } from "../../storage/repos/workouts-repo.ts";
import { deloadSets, methodDetails, methodNotes } from "../../domain/training-methods.ts";
import { routineProgress, type StoredRoutinePlan } from "./tools/index.ts";

/** What changes with who shows the session: without a routine, whom to ask for one; after it, whom to tell. */
export type TodayTexts = { noRoutine: string; closing: string };
export type TodayWorkoutDeps = { plans: PlansRepo; workouts: WorkoutsRepo; timezone: string; now: Date; texts?: TodayTexts };

export const NO_ROUTINE_REPLY =
  "Todavía no tienes una rutina activa. Si quieres, pídeme que te prepare una y se la encargo al entrenador.";

const LOG_IT = "Cuando termines, cuéntame cómo ha ido (por ejemplo, «press banca 4x8 con 80») y lo apunto.";
const MAIN_TEXTS: TodayTexts = { noRoutine: NO_ROUTINE_REPLY, closing: LOG_IT };
export const TRAINER_TEXTS: TodayTexts = { noRoutine: "Todavía no tienes una rutina activa. Pídemela y la preparo.", closing: LOG_IT };
export const DIETITIAN_TEXTS: TodayTexts = {
  noRoutine: "Todavía no tienes una rutina activa: pídesela al entrenador.",
  closing: "Cuando termines, cuéntale al entrenador cómo ha ido y te lo apunta.",
};

/** The physio's caution of an exercise or activity, after its line. */
const cautionSuffix = (caution: string | undefined) => (caution === undefined ? "" : `. Cuidado: ${caution}`);

/** What follows the session when an exercise of it carries a caution of the physio. */
export const CAUTION_FOOTNOTE =
  "* El fisioterapeuta ha dejado un reparo en los ejercicios marcados: hazlos con cuidado y consulta a un profesional " +
  "sanitario si te molestan.";

const SECTIONS = { strength: "Fuerza:", mobility: "Movilidad:", stretch: "Estiramientos:" } as const;

function dayLines(day: RoutineDay, deload: boolean): string[] {
  // Titles only when the day mixes strength with something else.
  const titled = day.exercises.some((e) => e.kind !== undefined);
  const lines = day.exercises.flatMap((e, i) => {
    const kind = e.kind ?? "strength";
    const title = titled && (i === 0 || kind !== (day.exercises[i - 1]?.kind ?? "strength")) ? [SECTIONS[kind]] : [];
    const sets = deload && e.kind === undefined ? deloadSets(e.sets) : e.sets;
    const how = methodDetails(e, day.exercises).map((text) => `, ${text}`).join("");
    const rir = e.rir === undefined ? "" : `, RIR ${e.rir}`;
    const notes = e.notes === undefined || e.notes === "" ? "" : ` (${e.notes})`;
    return [...title, `- ${cautionLabel(e.exercise, e.caution)}: ${sets} × ${repsText(e)}${rir}${how}${notes}${cautionSuffix(e.caution)}`];
  });
  if (day.activity !== undefined) {
    const { type, durationMin, intensity, details, caution } = day.activity;
    lines.push(`- ${cautionLabel(type, caution)}: ${durationMin} min, intensidad ${INTENSITY_LABELS[intensity]}${details === undefined ? "" : ` (${details})`}${cautionSuffix(caution)}`);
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
export function todayWorkout({ plans, workouts, timezone, now, texts = MAIN_TEXTS }: TodayWorkoutDeps): string {
  const active = plans.getActive("training");
  if (active === null) return texts.noRoutine;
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
  const deload = plan.deloadWeek !== undefined && routineProgress(active, timezone, now, null)?.week === plan.deloadWeek;
  const notes = methodNotes(session.day.exercises);
  return [
    heading,
    ...(deload ? ["Es tu semana de descarga: la mitad de las series, con la misma carga y sin apurar."] : []),
    ...dayLines(session.day, deload),
    ...(notes.length === 0 ? [] : ["", ...notes]),
    ...(hasCaution(session.day) ? ["", CAUTION_FOOTNOTE] : []),
    "",
    texts.closing,
  ].join("\n");
}

import type { StoredRoutinePlan } from "../../agents/trainer/tools/index.ts";
import { CAUTION_FOOTNOTE } from "../../agents/trainer/today.ts";
import { localIsoDate } from "../../domain/dates.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import {
  cautionLabel,
  EQUIPMENT_LABELS,
  EXERCISE_KIND_LABELS,
  hasCautions,
  INTENSITY_LABELS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  repsText,
  TRAINING_GOAL_LABELS,
  type Exercise,
  type MuscleGroup,
  type RoutineDay,
} from "../../domain/training.ts";
import { methodDetails, methodNotes, sessionMinutes } from "../../domain/training-methods.ts";
import type { StoredPlan } from "../../storage/repos/plans-repo.ts";
import {
  capitalize,
  documentFrame,
  formatList,
  formatLocalDate,
  formatNumber,
  PDF_PROFESSIONAL_ADVICE,
  type PdfBlock,
  type PdfDocumentModel,
  type PdfMuscles,
  type PdfSection,
} from "../document.ts";

export type RoutinePdfData = {
  /** A stored routine (type `training`). */
  plan: StoredPlan;
  /** The catalog entry of each exercise of the routine, by the name the routine uses. One that is missing has no drawing. */
  exercises: Map<string, Exercise>;
  /** Whether the user has active injuries: the PDF then recommends seeing a professional. */
  activeInjuries: boolean;
  /** The default duration of the criteria, for a routine saved before durations existed; null without criteria. */
  defaultDurationWeeks: number | null;
  generatedAt: Date;
  timezone: string;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

type RoutineExercise = RoutineDay["exercises"][number];
type Catalog = RoutinePdfData["exercises"];

const unique = <T>(values: T[]) => [...new Set(values)];

/** The groups of some exercises: the ones they are for, and the others that help. */
function musclesOf(exercises: (Exercise | undefined)[]): PdfMuscles | null {
  const known = exercises.filter((e) => e !== undefined);
  if (known.length === 0) return null;
  const main = unique(known.map((e) => e.muscleGroup));
  return { main, secondary: unique(known.flatMap((e) => e.secondaryGroups)).filter((group) => !main.includes(group)) };
}
const groupNames = (groups: MuscleGroup[]) => capitalize(formatList(groups.map((group) => MUSCLE_GROUP_LABELS[group])));

function exerciseBlock(e: RoutineExercise, i: number, day: RoutineDay, catalog: Catalog): PdfBlock {
  const known = catalog.get(e.exercise);
  const { method, superset, loadPct, loadKg } = e;
  const tags = [
    ...(e.kind === undefined ? [] : [EXERCISE_KIND_LABELS[e.kind]]),
    ...methodDetails({ superset, method }, day.exercises),
    ...(known?.equipment === undefined || known.equipment === "other" ? [] : [EQUIPMENT_LABELS[known.equipment]]),
  ];
  return {
    kind: "exercise",
    number: i + 1,
    title: cautionLabel(e.exercise, e.caution),
    tags: tags.map(capitalize),
    figures: [
      { label: e.unit === "seconds" ? "Series × tiempo" : "Series × reps", value: `${e.sets} × ${repsText(e, true)}` },
      ...(e.rir === undefined ? [] : [{ label: "RIR", value: formatNumber(e.rir, 1) }]),
      ...(e.restSec === undefined ? [] : [{ label: "Descanso", value: `${e.restSec} s` }]),
      ...(e.tempo === undefined ? [] : [{ label: "Tempo", value: e.tempo }]),
    ],
    notes: [...methodDetails({ loadPct, loadKg }, []), ...(e.notes === undefined || e.notes === "" ? [] : [e.notes])].map(capitalize),
    caution: e.caution === undefined ? null : `Cuidado: ${e.caution}`,
    muscles: musclesOf([known]),
  };
}

function activityBlock({ type, durationMin, intensity, details, caution }: NonNullable<RoutineDay["activity"]>): PdfBlock {
  return {
    kind: "exercise",
    number: null,
    title: cautionLabel(type, caution),
    tags: [],
    figures: [
      { label: "Duración", value: `${durationMin} min` },
      { label: "Intensidad", value: capitalize(INTENSITY_LABELS[intensity]) },
    ],
    notes: details === undefined ? [] : [details],
    caution: caution === undefined ? null : `Cuidado: ${caution}`,
    muscles: null,
  };
}

/** Roughly how long a day takes: its exercises, estimated by code, and its activity. */
const minutesOf = (day: RoutineDay) => sessionMinutes(day.exercises) + (day.activity?.durationMin ?? 0);

/** What a day has: «5 ejercicios», «Boxeo», «3 ejercicios y Carrera». */
const contentOf = (day: RoutineDay) =>
  formatList([
    ...(day.exercises.length === 0 ? [] : [plural(day.exercises.length, "ejercicio", "ejercicios")]),
    ...(day.activity === undefined ? [] : [day.activity.type]),
  ]);

/** RIR is not a word everybody knows: explained once, if the routine uses it. */
const RIR_NOTE = "RIR: repeticiones que te guardas al terminar la serie. Con RIR 2, paras cuando aún podrías hacer dos más.";

/**
 * The routine's PDF from its stored plan, one thing per page: the week at a glance; each day with its
 * exercises (sets × reps, RIR, rest, notes and the muscles they work) or its activity, and the physio's
 * cautions with «*» and «Cuidado: …»; and the progression with the weekly sets that the code counted.
 */
export function buildRoutineDocument(data: RoutinePdfData): PdfDocumentModel {
  const { plan: stored, exercises: catalog, activeInjuries, defaultDurationWeeks, generatedAt, timezone } = data;
  const content = stored.content as StoredRoutinePlan;
  const { plan } = content;
  const frame = documentFrame("Rutina", stored.version, generatedAt, timezone);

  const rotation = plan.days.every((day) => day.weekday === undefined);
  const durationWeeks = content.durationWeeks ?? defaultDurationWeeks;
  // A new routine starts on the day it is activated; a variation, on the start of its series.
  const startedOn = content.startedOn ?? (stored.activatedAt === null ? null : localIsoDate(new Date(stored.activatedAt), timezone));

  const health: PdfBlock[] = [];
  if (content.generic) {
    health.push({
      kind: "paragraph",
      style: "caution",
      text: "Rutina genérica: se hizo antes de terminar la entrevista y no está ajustada a tu objetivo.",
    });
  }
  const cautions = hasCautions(plan);
  if (cautions || activeInjuries) health.push({ kind: "paragraph", style: "caution", text: PDF_PROFESSIONAL_ADVICE });
  if (cautions) health.push({ kind: "paragraph", style: "caution", text: CAUTION_FOOTNOTE });

  const whenOf = (day: RoutineDay, i: number) => (day.weekday !== undefined ? DAY_ES[day.weekday] : rotation ? `día ${i + 1}` : "sin día fijo");
  const daysMuscles = plan.days.map((day) => musclesOf(day.exercises.map((e) => catalog.get(e.exercise))));

  const week: PdfBlock = {
    kind: "table",
    columns: [
      { header: "Día", width: 16 },
      { header: "Sesión", width: 24 },
      { header: "Contenido", width: 20 },
      { header: "Qué trabajas", width: 26 },
      { header: "Duración", width: 14, align: "right" },
    ],
    rows: plan.days.map((day, i) => {
      const muscles = daysMuscles[i] ?? null;
      return { cells: [capitalize(whenOf(day, i)), day.name, contentOf(day), muscles === null ? "" : groupNames(muscles.main), `Unos ${minutesOf(day)} min`] };
    }),
  };

  const days = plan.days.map((day, i): PdfSection => {
    const muscles = daysMuscles[i] ?? null;
    return {
      title: day.name,
      subtitle: `${capitalize(whenOf(day, i))} · ${contentOf(day)} · unos ${minutesOf(day)} min`,
      newPage: true,
      blocks: [
        ...(muscles === null
          ? []
          : [
              {
                kind: "bodyMap" as const,
                muscles,
                mainLabel: groupNames(muscles.main),
                secondaryLabel: muscles.secondary.length === 0 ? null : groupNames(muscles.secondary),
              },
            ]),
        ...day.exercises.map((e, j) => exerciseBlock(e, j, day, catalog)),
        ...(day.activity === undefined ? [] : [activityBlock(day.activity)]),
      ],
    };
  });

  const trained = MUSCLE_GROUPS.flatMap((group) => {
    const count = content.weeklySets[group] ?? 0;
    return count > 0 ? [{ group, count }] : [];
  });
  const most = Math.max(...trained.map(({ count }) => count));

  const exercises = plan.days.flatMap((day) => day.exercises);
  const methods = [...(exercises.some((e) => e.rir !== undefined) ? [RIR_NOTE] : []), ...methodNotes(exercises)];
  const sections: PdfSection[] = [
    { title: "Tu semana", blocks: [...health, week] },
    ...(plan.notes === undefined ? [] : [{ title: "Notas", blocks: [{ kind: "paragraph" as const, text: plan.notes }] }]),
    ...(methods.length === 0 ? [] : [{ title: "Cómo se hacen", blocks: methods.map((text) => ({ kind: "paragraph" as const, text })) }]),
    ...days,
    {
      title: "Progresión",
      subtitle: "Cómo avanzar semana a semana",
      newPage: true,
      blocks: [
        { kind: "paragraph", text: plan.progression },
        ...(plan.deloadWeek === undefined
          ? []
          : [{ kind: "paragraph" as const, text: `Semana ${plan.deloadWeek}, de descarga: la mitad de las series, con la misma carga y sin apurar.` }]),
      ],
    },
  ];
  if (trained.length > 0) {
    sections.push({
      title: "Series semanales por grupo muscular",
      blocks: [
        {
          kind: "shares",
          series: ["Series"],
          rows: trained.map(({ group, count }) => ({
            label: capitalize(MUSCLE_GROUP_LABELS[group]),
            detail: formatNumber(count, 1),
            parts: [(count / most) * 100],
          })),
        },
        { kind: "paragraph", style: "muted", text: "Calculadas por código: solo cuenta el grupo principal de cada ejercicio de fuerza." },
      ],
    });
  }

  return {
    title: "Rutina",
    fileName: `rutina-v${stored.version}.pdf`,
    meta: [
      frame.version,
      { label: "Fase", value: content.phase },
      ...(content.goal === undefined ? [] : [{ label: "Objetivo", value: capitalize(TRAINING_GOAL_LABELS[content.goal]) }]),
      ...(durationWeeks === null ? [] : [{ label: "Duración", value: plural(durationWeeks, "semana", "semanas") }]),
      {
        label: "Organización",
        value:
          rotation && plan.sessionsPerWeek !== undefined
            ? `Rotación, ${plural(plan.sessionsPerWeek, "sesión", "sesiones")} por semana`
            : "Días fijos de la semana",
      },
      ...(startedOn === null ? [] : [{ label: "Inicio", value: formatLocalDate(startedOn) }]),
      frame.generated,
    ],
    sections,
    footer: frame.footer,
  };
}

import type { StoredRoutinePlan } from "../../agents/trainer/tools/index.ts";
import { CAUTION_FOOTNOTE } from "../../agents/trainer/today.ts";
import { localIsoDate } from "../../domain/dates.ts";
import { DAY_ES } from "../../domain/profile-form.ts";
import {
  cautionLabel,
  EXERCISE_KIND_LABELS,
  hasCautions,
  INTENSITY_LABELS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  repsText,
  TRAINING_GOAL_LABELS,
  type RoutineDay,
} from "../../domain/training.ts";
import { methodDetails, methodNotes } from "../../domain/training-methods.ts";
import type { StoredPlan } from "../../storage/repos/plans-repo.ts";
import {
  capitalize,
  documentFrame,
  formatLocalDate,
  formatNumber,
  PDF_PROFESSIONAL_ADVICE,
  type PdfBlock,
  type PdfDocumentModel,
  type PdfRow,
  type PdfSection,
} from "../document.ts";

export type RoutinePdfData = {
  /** A stored routine (type `training`). */
  plan: StoredPlan;
  /** Whether the user has active injuries: the PDF then recommends seeing a professional. */
  activeInjuries: boolean;
  /** The default duration of the criteria, for a routine saved before durations existed; null without criteria. */
  defaultDurationWeeks: number | null;
  generatedAt: Date;
  timezone: string;
};

const DASH = "—";
const withCaution = (text: string, caution: string | undefined) =>
  caution === undefined ? text : [text, `Cuidado: ${caution}`].filter((t) => t !== "").join(". ");

function dayRows(day: RoutineDay): PdfRow[] {
  const rows: PdfRow[] = day.exercises.map((e) => {
    const row: PdfRow = {
      cells: [
        cautionLabel(e.exercise, e.caution),
        `${e.sets} × ${repsText(e, true)}`,
        e.rir === undefined ? DASH : formatNumber(e.rir, 1),
        withCaution([...(e.kind === undefined ? [] : [EXERCISE_KIND_LABELS[e.kind]]), ...methodDetails(e, day.exercises), ...(e.notes === undefined || e.notes === "" ? [] : [e.notes])].map((text, i) => (i === 0 ? capitalize(text) : text)).join(". "), e.caution),
      ],
    };
    return e.caution === undefined ? row : { ...row, style: "caution" };
  });
  if (day.activity !== undefined) {
    const { type, durationMin, intensity, details, caution } = day.activity;
    const row: PdfRow = {
      cells: [cautionLabel(type, caution), `${durationMin} min`, DASH, withCaution(`Intensidad ${INTENSITY_LABELS[intensity]}${details === undefined ? "" : `. ${details}`}`, caution)],
    };
    rows.push(caution === undefined ? row : { ...row, style: "caution" });
  }
  return rows;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The routine's PDF from its stored plan: each day with its weekday or its place in the rotation, its
 * exercises (sets × reps, RIR, notes) or activity, the physio's cautions with «*» and «Cuidado: …»,
 * the progression and the weekly sets that the code counted.
 */
export function buildRoutineDocument(data: RoutinePdfData): PdfDocumentModel {
  const { plan: stored, activeInjuries, defaultDurationWeeks, generatedAt, timezone } = data;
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

  const days = plan.days.map((day, i): PdfBlock => {
    const when = day.weekday !== undefined ? DAY_ES[day.weekday] : rotation ? `día ${i + 1}` : "sin día fijo";
    return {
      kind: "table",
      title: `${day.name} (${when})`,
      columns: [
        { header: "Ejercicio", width: 34 },
        { header: "Series × reps", width: 16 },
        { header: "RIR", width: 8, align: "right" },
        { header: "Notas", width: 42 },
      ],
      rows: dayRows(day),
    };
  });

  const sets = MUSCLE_GROUPS.filter((group) => (content.weeklySets[group] ?? 0) > 0).map((group) => ({
    cells: [capitalize(MUSCLE_GROUP_LABELS[group]), formatNumber(content.weeklySets[group] ?? 0, 1)],
  }));

  // The routine's general notes (warm-up and the like) go first: read before the sessions, and
  // never a short section left alone on the last page.
  const methods = methodNotes(plan.days.flatMap((day) => day.exercises));
  const sections: PdfSection[] = [
    ...(plan.notes === undefined ? [] : [{ title: "Notas", blocks: [{ kind: "paragraph" as const, text: plan.notes }] }]),
    { title: "Sesiones", blocks: [...health, ...days] },
    ...(methods.length === 0 ? [] : [{ title: "Cómo se hacen", blocks: methods.map((text) => ({ kind: "paragraph" as const, text })) }]),
    {
      title: "Progresión",
      blocks: [
        { kind: "paragraph", text: plan.progression },
        ...(plan.deloadWeek === undefined
          ? []
          : [{ kind: "paragraph" as const, text: `Semana ${plan.deloadWeek}, de descarga: la mitad de las series, con la misma carga y sin apurar.` }]),
      ],
    },
  ];
  if (sets.length > 0) {
    sections.push({
      title: "Series semanales por grupo muscular",
      blocks: [
        {
          kind: "table",
          columns: [
            { header: "Grupo muscular", width: 70 },
            { header: "Series", width: 30, align: "right" },
          ],
          rows: sets,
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

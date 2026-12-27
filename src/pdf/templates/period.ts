import { DAY_ES } from "../../domain/profile-form.ts";
import { ENERGY_SOURCE } from "../../domain/energy.ts";
import { rangeName, type MealDayStatus, type MealReport, type TrainingReport } from "../../domain/period-report.ts";
import { weekdayOf } from "../../domain/schedule.ts";
import type { DateRange } from "../../domain/checkin.ts";
import { signed } from "../../progress/evolution.ts";
import { capitalize, formatDateTime, formatList, formatNumber, PDF_HEALTH_NOTICE, type PdfBlock, type PdfDocumentModel, type PdfSection, type PdfStat } from "../document.ts";

type Frame = { range: DateRange; generatedAt: Date; timezone: string };

const DASH = "—";
const kcal = (value: number | null) => (value === null ? DASH : `${formatNumber(value, 0)} kcal`);
const signedKcal = (value: number | null) => (value === null ? DASH : `${signed(Math.round(value))} kcal`);
const signedPct = (value: number | null) => (value === null ? DASH : `${signed(value)} %`);
/** «Lun 5/1». */
const shortDay = (date: string) => `${capitalize(DAY_ES[weekdayOf(date)].slice(0, 3))} ${Number(date.slice(8))}/${Number(date.slice(5, 7))}`;

function frame(title: string, file: string, { range, generatedAt, timezone }: Frame, sections: PdfSection[]): PdfDocumentModel {
  const generated = formatDateTime(generatedAt, timezone);
  return {
    title,
    fileName: `${file}-${range.from}-${range.to}.pdf`,
    meta: [
      { label: "Periodo", value: capitalize(rangeName(range)) },
      { label: "Generado", value: generated },
    ],
    sections,
    footer: { label: `${title}, ${rangeName(range)}. Generado el ${generated}`, notice: PDF_HEALTH_NOTICE },
  };
}

const MEAL_STATUS: Record<MealDayStatus, string> = {
  within: "Dentro",
  over: "Por encima",
  under: "Por debajo",
  no_target: "Sin dieta",
  missing: "Sin apuntar",
  closed: "No se apuntó",
  in_progress: "En curso",
};

/** What was eaten each day against the diet active that day. */
export function buildMealsReport(report: MealReport, context: Frame): PdfDocumentModel {
  const { average, averageTarget: target } = report;
  const stats: PdfStat[] = [
    { label: "Media diaria", value: average === null ? DASH : formatNumber(average.kcal, 0), unit: "kcal", strong: true },
    ...(report.averageDeviationKcal === null
      ? []
      : [{ label: "Desvío medio", value: signed(Math.round(report.averageDeviationKcal)), unit: "kcal", note: `${signedPct(report.averageDeviationPct)} frente al objetivo` }]),
    ...(report.comparedDays === 0
      ? []
      : [{ label: "Días en objetivo", value: `${report.within} de ${report.comparedDays}`, note: `Por encima: ${report.over}. Por debajo: ${report.under}` }]),
    { label: "Días apuntados", value: `${report.loggedDays} de ${report.loggedDays + report.missingDays}` },
  ];
  const summary: PdfBlock[] = [{ kind: "stats", items: stats }];
  if (average !== null) {
    const macros = [["Proteínas", "proteinG"], ["Hidratos", "carbsG"], ["Grasas", "fatG"]] as const;
    summary.push({
      kind: "table",
      title: "Macronutrientes, media diaria",
      columns: [{ header: "", width: 40 }, { header: "Ingerido", width: 30, align: "right" }, { header: "Objetivo", width: 30, align: "right" }],
      rows: macros.map(([name, key]) => ({ cells: [name, `${formatNumber(average[key], 0)} g`, target === null ? DASH : `${formatNumber(target[key], 0)} g`] })),
    });
  }
  summary.push({
    kind: "paragraph",
    style: "muted",
    text:
      `Un día está dentro del objetivo si se desvía como mucho un ${formatNumber(report.tolerancePct)} %. Los días sin comidas apuntadas y el día en curso no ` +
      "entran en las medias. Un día con comidas sin apuntar parece más bajo de lo que fue. El objetivo es el de la dieta activa ese día.",
  });
  return frame("Informe de comidas", "informe-comidas", context, [
    { title: "Resumen", blocks: summary },
    {
      title: "Día a día",
      blocks: [
        {
          kind: "table",
          columns: [
            { header: "Día", width: 14 },
            { header: "Comidas", width: 12, align: "right" },
            { header: "Previsto", width: 15, align: "right" },
            { header: "Ingerido", width: 15, align: "right" },
            { header: "Desvío", width: 15, align: "right" },
            { header: "%", width: 11, align: "right" },
            { header: "Resultado", width: 18, align: "right" },
          ],
          rows: report.days.map((day) => ({
            cells: [shortDay(day.date), String(day.meals), kcal(day.targetKcal), kcal(day.eaten?.kcal ?? null), signedKcal(day.deviationKcal), signedPct(day.deviationPct), MEAL_STATUS[day.status]],
          })),
        },
      ],
    },
  ]);
}

const setText = ({ reps, loadKg, unit }: TrainingReport["progress"][number]["first"]) =>
  `${reps}${unit === "seconds" ? " s" : " rep."}${loadKg === null ? "" : ` × ${formatNumber(loadKg, 2)} kg`}`;

/** What was trained, against the routine active each day. `energy` false leaves every calorie out. */
export function buildTrainingReport(report: TrainingReport, energy: boolean, context: Frame): PdfDocumentModel {
  const { planned } = report;
  const minutes = (entry: { minutes: number; minutesEstimated?: boolean }) => `${entry.minutesEstimated === true ? "~" : ""}${entry.minutes} min`;
  const energyColumn = energy ? [{ header: "Gasto est.", width: 20, align: "right" as const }] : [];
  const energyCell = (value: number | null) => (energy ? [value === null ? "Sin estimación" : kcal(value)] : []);
  const sections: PdfSection[] = [
    {
      title: "Resumen",
      blocks: [
        {
          kind: "stats",
          items: [
            { label: "Días entrenados", value: String(report.trainedDays), strong: true },
            ...(planned === null ? [] : [{ label: "Sesiones previstas", value: `${planned.done} de ${planned.total}`, note: "Hechas, también si las cambiaste de día en la semana" }]),
            { label: "Tiempo", value: String(report.minutes), unit: "min" },
            ...(energy && report.kcal !== null ? [{ label: "Gasto estimado", value: formatNumber(report.kcal, 0), unit: "kcal" }] : []),
          ],
        },
      ],
    },
  ];
  if (report.kinds.length > 0) {
    sections.push({
      title: "Tipos de entrenamiento",
      blocks: [
        {
          kind: "table",
          columns: [{ header: "Tipo", width: energy ? 40 : 60 }, { header: "Sesiones", width: 20, align: "right" }, { header: "Tiempo", width: 20, align: "right" }, ...energyColumn],
          rows: report.kinds.map((kind) => ({ cells: [kind.name, String(kind.sessions), minutes(kind), ...energyCell(kind.kcal)] })),
        },
      ],
    });
  }
  if (report.days.length > 0) {
    const notes = [
      ...(report.days.some((day) => day.minutesEstimated) ? ["«~»: no dijiste cuánto duró; es lo que se calcula para la sesión."] : []),
      ...(energy
        ? [
            "El gasto es una estimación con tu peso, el tiempo y la intensidad, e incluye lo que gastarías en reposo: no lo uses para comer más. " +
              `Valores: ${ENERGY_SOURCE}.`,
          ]
        : []),
      ...(energy && report.withoutEstimate.length > 0 ? [`Sin estimación: ${formatList(report.withoutEstimate)}.`] : []),
    ];
    sections.push({
      title: "Día a día",
      blocks: [
        {
          kind: "table",
          columns: [{ header: "Día", width: 20 }, { header: "Entreno", width: energy ? 40 : 60 }, { header: "Tiempo", width: 20, align: "right" }, ...energyColumn],
          rows: report.days.map((day) => ({ cells: [shortDay(day.date), day.what, minutes(day), ...energyCell(day.kcal)] })),
        },
        ...notes.map((text): PdfBlock => ({ kind: "paragraph", style: "muted", text })),
      ],
    });
  }
  if (planned !== null && planned.missed.length > 0) {
    sections.push({
      title: "Sesiones previstas sin hacer",
      blocks: [
        {
          kind: "table",
          columns: [{ header: "Día", width: 25 }, { header: "Sesión", width: 45 }, { header: "", width: 30, align: "right" }],
          rows: planned.missed.map(({ date, session, said }) => ({ cells: [shortDay(date), session, said ? "No entrenaste" : "Sin apuntar"] })),
        },
      ],
    });
  }
  if (report.progress.length > 0) {
    sections.push({
      title: "Evolución de las cargas",
      blocks: [
        {
          kind: "table",
          title: "Serie más pesada del primer y del último día",
          columns: [{ header: "Ejercicio", width: 40 }, { header: "Primer día", width: 30, align: "right" }, { header: "Último día", width: 30, align: "right" }],
          rows: report.progress.map(({ exercise, first, last }) => ({ cells: [exercise, `${setText(first)} (${shortDay(first.date)})`, `${setText(last)} (${shortDay(last.date)})`] })),
        },
      ],
    });
  }
  return frame("Informe de entrenos", "informe-entrenos", context, sections);
}

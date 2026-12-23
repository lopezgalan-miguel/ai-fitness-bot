import type { Sex } from "corparex-formulas";
import { estimateFatPct, type CurrentBody } from "../../domain/body.ts";
import { localIsoDate } from "../../domain/dates.ts";
import { changeOf, signed } from "../../progress/evolution.ts";
import type { BodySnapshot } from "../../progress/progress-source.ts";
import {
  formatDateTime,
  formatLocalDate,
  formatNumber,
  PDF_HEALTH_NOTICE,
  type PdfBlock,
  type PdfDocumentModel,
  type PdfSection,
  type PdfStat,
} from "../document.ts";

export type BodyReport = {
  current: CurrentBody;
  /** Oldest first. */
  history: BodySnapshot[];
  generatedAt: Date;
  timezone: string;
};

const MAX_ROWS = 10;
const ratio = (value: number) => value.toFixed(2).replace(".", ",");

/** The body report, with the layout of Corparex: figures, metabolism, composition, ratios and evolution. */
export function buildBodyDocument({ current: body, history, generatedAt, timezone }: BodyReport): PdfDocumentModel {
  const today = localIsoDate(generatedAt, timezone);
  const { sex, age, heightCm, weightKg, waist, hip, metrics: m } = body;

  const current: PdfBlock[] = [
    {
      kind: "stats",
      items: [
        { label: "Peso", value: formatNumber(weightKg), unit: "kg" },
        { label: "IMC", value: formatNumber(m.bmi.value), badge: { text: m.bmi.label, tone: m.bmi.tone }, strong: true },
        ...(m.fat === null
          ? []
          : [
              {
                label: m.fat.measured ? "Grasa corporal" : "Grasa corporal estimada",
                value: formatNumber(m.fat.pct),
                unit: "%",
                badge: { text: m.fat.label, tone: m.fat.tone },
                note: m.fat.measured ? "Medición tuya" : "Estimación con el IMC y la cintura",
              },
            ]),
      ],
    },
  ];
  if (waist === null) {
    current.push({
      kind: "paragraph",
      style: "muted",
      text: "Mide tu cintura (y tu cadera) y dímelas para ver también los índices de cintura y, si no tienes una medición, la grasa estimada.",
    });
  }

  const metabolism: PdfStat[] = [
    { label: "Gasto en reposo", value: formatNumber(m.bmr.kcal, 0), unit: "kcal/día", note: `Fórmula: ${m.bmr.formula}` },
    ...(m.tdee === null
      ? []
      : [{ label: "Gasto diario", value: formatNumber(m.tdee.kcal, 0), unit: "kcal/día", note: `En reposo × ${formatNumber(m.tdee.factor, 3)}, por tu actividad` }]),
  ];

  const sections: PdfSection[] = [
    { title: "Hoy", blocks: current },
    { title: "Metabolismo", blocks: [{ kind: "stats", items: metabolism }] },
  ];

  const composition: PdfBlock[] = [];
  if (m.fat !== null && m.lean !== null) {
    composition.push({
      kind: "bars",
      title: "Distribución del peso",
      items: [
        { name: "Masa magra", detail: `${formatNumber(m.lean.pct)} % (${formatNumber(m.lean.kg)} kg)`, pct: m.lean.pct },
        {
          name: "Masa grasa",
          detail: `${formatNumber(m.fat.pct)} % (${formatNumber(m.fat.kg)} kg)`,
          pct: m.fat.pct,
          note: `Rango saludable a tu edad: del ${m.fat.range.min} % al ${m.fat.range.max} %`,
        },
      ],
    });
  }
  const ratios: PdfStat[] = [
    ...(m.waistHip === null
      ? []
      : [{ label: "Índice cintura-cadera", value: ratio(m.waistHip.value), badge: { text: m.waistHip.label, tone: m.waistHip.tone }, note: `Saludable: menos de ${ratio(m.waistHip.threshold)}` }]),
    ...(m.waistHeight === null
      ? []
      : [{ label: "Índice cintura-altura", value: ratio(m.waistHeight.value), badge: { text: m.waistHeight.label, tone: m.waistHeight.tone }, note: "Saludable: menos de 0,50" }]),
  ];
  if (ratios.length > 0) composition.push({ kind: "stats", items: ratios });
  if (composition.length > 0) sections.push({ title: "Composición", blocks: composition });

  if (history.length >= 2) sections.push(evolution(history, sex, heightCm));

  const generated = formatDateTime(generatedAt, timezone);
  return {
    title: "Informe corporal",
    fileName: `informe-corporal-${today}.pdf`,
    meta: [
      { label: "Generado", value: generated },
      { label: "Edad y altura", value: `${age} años, ${formatNumber(heightCm)} cm` },
      ...(waist === null ? [] : [{ label: "Cintura", value: `${formatNumber(waist.cm)} cm, ${formatLocalDate(waist.date)}` }]),
      ...(hip === null ? [] : [{ label: "Cadera", value: `${formatNumber(hip.cm)} cm, ${formatLocalDate(hip.date)}` }]),
    ],
    sections,
    footer: { label: `Informe corporal. Generado el ${generated}`, notice: PDF_HEALTH_NOTICE },
  };
}

function evolution(history: BodySnapshot[], sex: Sex, heightCm: number): PdfSection {
  const shown = history.slice(-MAX_ROWS);
  const show = (value: number | undefined, unit: string) => (value === undefined ? "—" : `${formatNumber(value)} ${unit}`);
  /** Estimated from the same day's weight and waist; a measured one says nothing here: they are not comparable. */
  const estimated = ({ weightKg, perimetersCm }: BodySnapshot) =>
    weightKg === undefined || perimetersCm?.waist === undefined ? undefined : estimateFatPct(weightKg / (heightCm / 100) ** 2, perimetersCm.waist, sex);
  const columns = [
    ["Peso", "kg", (s: BodySnapshot) => s.weightKg],
    ["Cintura", "cm", (s: BodySnapshot) => s.perimetersCm?.waist],
    ["Cadera", "cm", (s: BodySnapshot) => s.perimetersCm?.hip],
    ["Grasa medida", "%", (s: BodySnapshot) => s.bodyFatPct],
    ["Grasa est.", "%", estimated],
  ] as const;
  return {
    title: "Evolución",
    blocks: [
      {
        kind: "table",
        columns: [{ header: "Fecha", width: 30 }, ...columns.map(([header]) => ({ header, width: 14, align: "right" as const }))],
        rows: [
          ...shown.map((snapshot) => ({ cells: [formatLocalDate(snapshot.date), ...columns.map(([, unit, value]) => show(value(snapshot), unit))] })),
          {
            style: "total",
            cells: ["Cambio", ...columns.map(([, unit, value]) => {
              const change = changeOf(shown, value);
              return change === null ? "—" : `${signed(change.change)} ${unit}`;
            })],
          },
        ],
      },
    ],
  };
}

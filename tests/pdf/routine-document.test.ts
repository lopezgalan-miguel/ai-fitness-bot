import { describe, expect, it } from "vitest";
import { CAUTION_FOOTNOTE } from "../../src/agents/trainer/today.ts";
import { PDF_HEALTH_NOTICE, PDF_PROFESSIONAL_ADVICE, type PdfBlock, type PdfDocumentModel, type PdfTable } from "../../src/pdf/document.ts";
import { buildRoutineDocument } from "../../src/pdf/templates/routine.ts";
import { GENERATED_AT, GENERATED_ES, ROUTINE, routineStoredPlan } from "./fixtures.ts";

const base = { activeInjuries: false, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" };
const build = (extra: Partial<Parameters<typeof buildRoutineDocument>[0]> = {}) =>
  buildRoutineDocument({ plan: routineStoredPlan(), ...base, ...extra });

const section = (doc: PdfDocumentModel, title: string) => {
  const found = doc.sections.find((s) => s.title === title);
  if (found === undefined) throw new Error(`Sin sección ${title}`);
  return found;
};
const tables = (blocks: PdfBlock[]) => blocks.filter((b): b is PdfTable => b.kind === "table");
const texts = (doc: PdfDocumentModel) =>
  doc.sections.flatMap((s) => s.blocks.flatMap((b) => (b.kind === "paragraph" ? [b.text] : [])));

describe("buildRoutineDocument", () => {
  it("carries the title, the version, the generation date in Madrid, the duration and the health notice", () => {
    const doc = build();
    expect(doc.title).toBe("Rutina");
    expect(doc.fileName).toBe("rutina-v2.pdf");
    expect(doc.meta).toContainEqual({ label: "Versión", value: "2" });
    expect(doc.meta).toContainEqual({ label: "Generado", value: GENERATED_ES });
    expect(doc.meta).toContainEqual({ label: "Duración", value: "8 semanas" });
    expect(doc.meta).toContainEqual({ label: "Fase", value: "Recomposición" });
    expect(doc.meta).toContainEqual({ label: "Inicio", value: "15 de enero de 2026" });
    expect(doc.footer).toEqual({ label: `Rutina, versión 2. Generado el ${GENERATED_ES}`, notice: PDF_HEALTH_NOTICE });
  });

  it("shows each day with its weekday and its exercises as stored: sets × reps, RIR and notes", () => {
    const days = tables(section(build(), "Sesiones").blocks);
    expect(days.map((t) => t.title)).toEqual(["Torso (lunes)", "Pierna (jueves)", "Boxeo (sábado)"]);
    expect(days[0]!.columns.map((c) => c.header)).toEqual(["Ejercicio", "Series × reps", "RIR", "Notas"]);
    expect(days[0]!.rows[0]).toEqual({ cells: ["Press banca", "4 × 6–8", "2", "Pausa de 2 s abajo"] });
    expect(days[1]!.rows[0]).toEqual({ cells: ["Sentadilla", "5 × 5", "—", ""] });
    expect(days[2]!.rows[0]).toEqual({ cells: ["Boxeo", "60 min", "—", "Intensidad alta"] });
  });

  it("marks an exercise with a caution of the physio with «*» and «Cuidado: …», and explains the asterisk", () => {
    const doc = build();
    const torso = tables(section(doc, "Sesiones").blocks)[0]!;
    expect(torso.rows[1]).toEqual({ cells: ["*Press militar", "3 × 8–12", "1,5", "Cuidado: Rango corto, sin bloquear arriba"], style: "caution" });
    expect(texts(doc)).toContain(CAUTION_FOOTNOTE);
    expect(texts(doc)).toContain(PDF_PROFESSIONAL_ADVICE);
  });

  it("marks an activity with a caution the same way, after its own notes", () => {
    const plan = structuredClone(ROUTINE);
    plan.days[2]!.activity!.caution = "Sin golpeo con la mano izquierda";
    const boxing = tables(section(build({ plan: routineStoredPlan({ plan }) }), "Sesiones").blocks)[2]!;
    expect(boxing.rows[0]).toEqual({ cells: ["*Boxeo", "60 min", "—", "Intensidad alta. Cuidado: Sin golpeo con la mano izquierda"], style: "caution" });
  });

  it("recommends seeing a professional with active injuries even without cautions, and not otherwise", () => {
    const plan = structuredClone(ROUTINE);
    delete plan.days[0]!.exercises[1]!.caution;
    expect(texts(build({ plan: routineStoredPlan({ plan }) }))).not.toContain(PDF_PROFESSIONAL_ADVICE);
    const withInjury = texts(build({ plan: routineStoredPlan({ plan }), activeInjuries: true }));
    expect(withInjury).toContain(PDF_PROFESSIONAL_ADVICE);
    expect(withInjury).not.toContain(CAUTION_FOOTNOTE);
  });

  it("shows the progression, the notes and the weekly sets the code counted", () => {
    const doc = build();
    expect(texts(doc)).toContain(ROUTINE.progression);
    expect(texts(doc)).toContain("Calienta 10 minutos antes de cada sesión.");
    const sets = tables(section(doc, "Series semanales por grupo muscular").blocks)[0]!;
    expect(sets.rows.map((r) => r.cells)).toEqual([["Pecho", "4"], ["Hombros", "3"], ["Cuádriceps", "5"]]);
  });

  it("puts the routine's general notes first, before the sessions, so they never trail alone on the last page", () => {
    expect(build().sections.map((s) => s.title)).toEqual(["Notas", "Sesiones", "Progresión", "Series semanales por grupo muscular"]);
    const plan = structuredClone(ROUTINE);
    delete plan.notes;
    expect(build({ plan: routineStoredPlan({ plan }) }).sections.map((s) => s.title)).not.toContain("Notas");
  });

  it("a routine in rotation says so, with its sessions a week, and numbers its days", () => {
    const plan = { ...structuredClone(ROUTINE), sessionsPerWeek: 4 };
    for (const day of plan.days) delete day.weekday;
    const doc = build({ plan: routineStoredPlan({ plan, weeklySets: { chest: 5.3 } }) });
    expect(doc.meta).toContainEqual({ label: "Organización", value: "Rotación, 4 sesiones por semana" });
    expect(tables(section(doc, "Sesiones").blocks).map((t) => t.title)).toEqual(["Torso (día 1)", "Pierna (día 2)", "Boxeo (día 3)"]);
    expect(tables(section(doc, "Series semanales por grupo muscular").blocks)[0]!.rows[0]!.cells).toEqual(["Pecho", "5,3"]);
  });

  it("a variation counts from the start of its series; an older routine uses the default duration", () => {
    expect(build({ plan: routineStoredPlan({ startedOn: "2026-01-05" }) }).meta).toContainEqual({ label: "Inicio", value: "5 de enero de 2026" });
    const older = routineStoredPlan({});
    delete (older.content as { durationWeeks?: number }).durationWeeks;
    expect(build({ plan: older }).meta).toContainEqual({ label: "Duración", value: "6 semanas" });
  });

  it("marks a generic routine", () => {
    expect(texts(build({ plan: routineStoredPlan({ generic: true }) })).join(" ")).toContain("genérica");
  });
});

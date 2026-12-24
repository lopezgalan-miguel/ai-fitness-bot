import { describe, expect, it } from "vitest";
import { CAUTION_FOOTNOTE } from "../../src/agents/trainer/today.ts";
import { PDF_HEALTH_NOTICE, PDF_PROFESSIONAL_ADVICE, type PdfBlock, type PdfDocumentModel, type PdfExercise, type PdfTable } from "../../src/pdf/document.ts";
import { buildRoutineDocument } from "../../src/pdf/templates/routine.ts";
import { EXERCISES, GENERATED_AT, GENERATED_ES, ROUTINE, routineStoredPlan } from "./fixtures.ts";

const base = { exercises: EXERCISES, activeInjuries: false, defaultDurationWeeks: 6, generatedAt: GENERATED_AT, timezone: "Europe/Madrid" };
const build = (extra: Partial<Parameters<typeof buildRoutineDocument>[0]> = {}) =>
  buildRoutineDocument({ plan: routineStoredPlan(), ...base, ...extra });

const section = (doc: PdfDocumentModel, title: string) => {
  const found = doc.sections.find((s) => s.title === title);
  if (found === undefined) throw new Error(`Sin sección ${title}`);
  return found;
};
const tables = (blocks: PdfBlock[]) => blocks.filter((b): b is PdfTable => b.kind === "table");
const exercises = (doc: PdfDocumentModel, title: string) => section(doc, title).blocks.filter((b): b is PdfExercise => b.kind === "exercise");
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

  it("gives each day its own page, with its weekday and its exercises as stored: sets × reps, RIR and notes", () => {
    const doc = build();
    const days = doc.sections.filter((s) => s.blocks.some((b) => b.kind === "exercise"));
    expect(days.map((d) => d.title)).toEqual(["Torso", "Pierna", "Boxeo"]);
    expect(days.every((d) => d.newPage === true)).toBe(true);
    expect(days.map((d) => d.subtitle!.split(" · ").slice(0, 2))).toEqual([["Lunes", "2 ejercicios"], ["Jueves", "1 ejercicio"], ["Sábado", "Boxeo"]]);
    expect(exercises(doc, "Torso")[0]).toEqual({
      kind: "exercise",
      number: 1,
      title: "Press banca",
      tags: ["Barra"],
      figures: [{ label: "Series × reps", value: "4 × 6–8" }, { label: "RIR", value: "2" }],
      notes: ["Pausa de 2 s abajo"],
      caution: null,
      muscles: { main: ["chest"], secondary: ["triceps", "shoulders"] },
    });
    expect(exercises(doc, "Pierna")[0]).toMatchObject({ figures: [{ label: "Series × reps", value: "5 × 5" }], notes: [] });
    expect(exercises(doc, "Boxeo")[0]).toMatchObject({
      number: null,
      title: "Boxeo",
      figures: [{ label: "Duración", value: "60 min" }, { label: "Intensidad", value: "Alta" }],
      muscles: null,
    });
  });

  it("shows the method, the superset, the rest, the tempo and the load of an exercise", () => {
    const plan = structuredClone(ROUTINE);
    for (const e of plan.days[0]!.exercises) Object.assign(e, { sets: 3, superset: "A" });
    Object.assign(plan.days[0]!.exercises[0]!, { method: "drop_set", restSec: 90, tempo: "3-1-X", loadPct: 75, loadKg: 62.5 });
    const doc = build({ plan: routineStoredPlan({ plan }) });
    const [bench] = exercises(doc, "Torso");
    expect(bench!.tags).toEqual(["Superserie A", "Drop set", "Barra"]);
    expect(bench!.figures.slice(2)).toEqual([{ label: "Descanso", value: "90 s" }, { label: "Tempo", value: "3-1-X" }]);
    expect(bench!.notes[0]).toBe("75 % del máximo estimado, para empezar 62,5 kg");
    expect(texts(doc).join(" ")).toContain("Drop set: solo en la última serie");
  });

  it("draws the muscles of the day, and goes without the drawing for an exercise the catalog does not have", () => {
    expect(section(build(), "Torso").blocks[0]).toEqual({
      kind: "bodyMap",
      muscles: { main: ["chest", "shoulders"], secondary: ["triceps"] },
      mainLabel: "Pecho y hombros",
      secondaryLabel: "Tríceps",
    });
    const doc = build({ exercises: new Map() });
    expect(section(doc, "Torso").blocks.map((b) => b.kind)).toEqual(["exercise", "exercise"]);
    expect(exercises(doc, "Torso")[0]!.muscles).toBeNull();
  });

  it("opens with the week at a glance", () => {
    const week = tables(section(build(), "Tu semana").blocks)[0]!;
    expect(week.rows.map((r) => r.cells.slice(0, 4))).toEqual([
      ["Lunes", "Torso", "2 ejercicios", "Pecho y hombros"],
      ["Jueves", "Pierna", "1 ejercicio", "Cuádriceps"],
      ["Sábado", "Boxeo", "Boxeo", ""],
    ]);
    expect(week.rows[2]!.cells[4]).toBe("Unos 60 min");
  });

  it("marks an exercise with a caution of the physio with «*» and «Cuidado: …», and explains the asterisk", () => {
    const doc = build();
    expect(exercises(doc, "Torso")[1]).toMatchObject({ title: "*Press militar", caution: "Cuidado: Rango corto, sin bloquear arriba" });
    expect(texts(doc)).toContain(CAUTION_FOOTNOTE);
    expect(texts(doc)).toContain(PDF_PROFESSIONAL_ADVICE);
  });

  it("marks an activity with a caution the same way", () => {
    const plan = structuredClone(ROUTINE);
    plan.days[2]!.activity!.caution = "Sin golpeo con la mano izquierda";
    const [boxing] = exercises(build({ plan: routineStoredPlan({ plan }) }), "Boxeo");
    expect(boxing).toMatchObject({ title: "*Boxeo", caution: "Cuidado: Sin golpeo con la mano izquierda" });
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
    expect(section(doc, "Series semanales por grupo muscular").blocks[0]).toMatchObject({
      rows: [
        { label: "Pecho", detail: "4", parts: [80] },
        { label: "Hombros", detail: "3", parts: [60] },
        { label: "Cuádriceps", detail: "5", parts: [100] },
      ],
    });
  });

  it("puts the routine's general notes and how to read it before the sessions", () => {
    expect(build().sections.map((s) => s.title)).toEqual(["Tu semana", "Notas", "Cómo se hacen", "Torso", "Pierna", "Boxeo", "Progresión", "Series semanales por grupo muscular"]);
    const plan = structuredClone(ROUTINE);
    delete plan.notes;
    expect(build({ plan: routineStoredPlan({ plan }) }).sections.map((s) => s.title)).not.toContain("Notas");
  });

  it("a routine in rotation says so, with its sessions a week, and numbers its days", () => {
    const plan = { ...structuredClone(ROUTINE), sessionsPerWeek: 4 };
    for (const day of plan.days) delete day.weekday;
    const doc = build({ plan: routineStoredPlan({ plan, weeklySets: { chest: 5.3 } }) });
    expect(doc.meta).toContainEqual({ label: "Organización", value: "Rotación, 4 sesiones por semana" });
    expect(tables(section(doc, "Tu semana").blocks)[0]!.rows.map((r) => r.cells[0])).toEqual(["Día 1", "Día 2", "Día 3"]);
    expect(section(doc, "Pierna").subtitle).toMatch(/^Día 2 · /);
    expect(section(doc, "Series semanales por grupo muscular").blocks[0]).toMatchObject({ rows: [{ label: "Pecho", detail: "5,3" }] });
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

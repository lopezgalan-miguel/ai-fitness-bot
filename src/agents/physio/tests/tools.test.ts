import { describe, expect, it, vi } from "vitest";
import { listInjuries, recordInjury, updateInjury } from "../tools/index.ts";
import { physioFixture } from "./fixtures.ts";

const shoulder = {
  zone: "Hombro derecho",
  description: "Molestia al levantar el brazo por encima de la cabeza",
  diagnosed: true,
  diagnosis: "Tendinopatía del supraespinoso",
  restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: ["shoulders"], notes: "Sin dolor por encima de 3 sobre 10" },
};

const knee = {
  zone: "Rodilla izquierda",
  description: "Molestia al bajar escaleras",
  diagnosed: false,
  restrictions: { avoidPatterns: ["impact"] },
};

describe("record_injury", () => {
  it("stores zone, description, diagnosis and restrictions, pending confirmation", () => {
    const { deps } = physioFixture();
    const result = recordInjury(deps, shoulder);
    expect(result).toMatchObject({ ok: true, injuryId: 1, restrictionsConfirmed: false, activeRoutineConflicts: [] });
    expect(deps.injuries.get(1)).toMatchObject({
      zone: "Hombro derecho",
      description: "Molestia al levantar el brazo por encima de la cabeza",
      diagnosed: true,
      diagnosis: "Tendinopatía del supraespinoso",
      restrictions: { avoidPatterns: ["overhead"], avoidMuscleGroups: ["shoulders"], notes: "Sin dolor por encima de 3 sobre 10" },
      restrictionsConfirmed: false,
      status: "active",
    });
  });

  it("stores an undiagnosed injury without a diagnosis", () => {
    const { deps } = physioFixture();
    expect(recordInjury(deps, knee)).toMatchObject({ ok: true, injuryId: 1 });
    expect(deps.injuries.get(1)).toMatchObject({ diagnosed: false, diagnosis: null, restrictions: { avoidPatterns: ["impact"], avoidMuscleGroups: [] } });
  });

  it("returns the exercises of the active routine that clash with the new injury", () => {
    const { deps } = physioFixture({ routine: true });
    const result = recordInjury(deps, shoulder);
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) return;
    expect(result.activeRoutineConflicts).toEqual([
      {
        day: "Torso",
        exercise: "Press banca",
        injuryId: 1,
        zone: "Hombro derecho",
        reasons: ["trabaja hombros como grupo secundario"],
      },
      {
        day: "Torso",
        exercise: "Press militar",
        injuryId: 1,
        zone: "Hombro derecho",
        reasons: ["implica brazos por encima de la cabeza", "trabaja hombros como grupo principal"],
      },
    ]);
  });

  it("finds no conflict when the restrictions do not touch the routine", () => {
    const { deps } = physioFixture({ routine: true });
    expect(recordInjury(deps, knee)).toMatchObject({ ok: true, activeRoutineConflicts: [] });
  });

  it("rejects an invalid injury or a future start, without saving", () => {
    const { deps } = physioFixture();
    expect(recordInjury(deps, { ...knee, restrictions: { avoidPatterns: ["running"] } })).toMatchObject({ ok: false });
    expect(recordInjury(deps, { ...knee, zone: "" })).toMatchObject({ ok: false });
    expect(recordInjury(deps, { ...knee, startedOn: "2026-01-16" })).toMatchObject({ ok: false, error: expect.stringContaining("futura") });
    expect(deps.injuries.list()).toEqual([]);
  });

  it("logs the call", () => {
    const { deps, lines } = physioFixture();
    recordInjury(deps, knee);
    expect(lines.map((l) => JSON.parse(l))).toContainEqual(expect.objectContaining({ msg: "tool_called", tool: "record_injury", ok: true }));
  });

  it("reports the id it saved through the callback", () => {
    const { deps } = physioFixture();
    const ids: number[] = [];
    recordInjury(deps, knee, (id) => ids.push(id));
    expect(ids).toEqual([1]);
  });
});

describe("update_injury", () => {
  it("changing the restrictions sends them back to pending and returns the new conflicts", () => {
    const { deps } = physioFixture({ routine: true });
    recordInjury(deps, knee);
    deps.injuries.confirmRestrictions(1, deps.now());
    const result = updateInjury(deps, { injuryId: 1, restrictions: { avoidPatterns: ["impact", "squat"] } });
    expect(result).toMatchObject({
      ok: true,
      injury: { id: 1, restrictionsConfirmed: false, status: "active" },
      activeRoutineConflicts: [{ day: "Pierna", exercise: "Sentadilla", injuryId: 1, reasons: ["implica sentadilla (flexión de rodilla y cadera con carga)"] }],
    });
    expect(deps.injuries.get(1)?.restrictionsConfirmed).toBe(false);
  });

  it("other changes keep the confirmation", () => {
    const { deps } = physioFixture();
    recordInjury(deps, knee);
    deps.injuries.confirmRestrictions(1, deps.now());
    expect(updateInjury(deps, { injuryId: 1, diagnosed: true, diagnosis: "Condropatía rotuliana" })).toMatchObject({
      ok: true,
      injury: { diagnosed: true, diagnosis: "Condropatía rotuliana", restrictionsConfirmed: true },
    });
  });

  it("marks it resolved today, as the local date in the user's time zone", () => {
    // 00:30 in Madrid on 16 January is still the 15th in UTC.
    const { deps } = physioFixture({ now: new Date("2026-01-15T23:30:00Z") });
    recordInjury(deps, knee);
    expect(updateInjury(deps, { injuryId: 1, resolved: true })).toMatchObject({
      ok: true,
      injury: { status: "resolved", resolvedOn: "2026-01-16" },
      activeRoutineConflicts: [],
    });
    expect(deps.injuries.listActive()).toEqual([]);
  });

  it("marks it resolved on the given date, never a future one", () => {
    const { deps } = physioFixture();
    recordInjury(deps, knee);
    expect(updateInjury(deps, { injuryId: 1, resolved: true, resolvedOn: "2026-01-20" })).toMatchObject({ ok: false });
    expect(deps.injuries.get(1)?.status).toBe("active");
    expect(updateInjury(deps, { injuryId: 1, resolved: true, resolvedOn: "2026-01-10" })).toMatchObject({
      ok: true,
      injury: { status: "resolved", resolvedOn: "2026-01-10" },
    });
  });

  it("changes and resolves in one transaction: if resolving fails, the change is not kept either", () => {
    const { deps } = physioFixture();
    recordInjury(deps, knee);
    vi.spyOn(deps.injuries, "resolve").mockImplementation(() => {
      throw new Error("disk full");
    });
    expect(updateInjury(deps, { injuryId: 1, description: "Ya no molesta", resolved: true })).toMatchObject({ ok: false });
    expect(deps.injuries.get(1)).toMatchObject({ description: "Molestia al bajar escaleras", status: "active" });
  });

  it("a resolved injury no longer clashes with the routine", () => {
    const { deps } = physioFixture({ routine: true });
    recordInjury(deps, shoulder);
    expect(updateInjury(deps, { injuryId: 1, resolved: true })).toMatchObject({ ok: true, activeRoutineConflicts: [] });
  });

  it("an unknown id, or nothing to change, is an error", () => {
    const { deps } = physioFixture();
    expect(updateInjury(deps, { injuryId: 99, description: "x" })).toMatchObject({ ok: false });
    recordInjury(deps, knee);
    expect(updateInjury(deps, { injuryId: 1 })).toMatchObject({ ok: false });
  });

  it("reports the id it changed through the callback, not on failure", () => {
    const { deps } = physioFixture();
    recordInjury(deps, knee);
    const ids: number[] = [];
    updateInjury(deps, { injuryId: 99, description: "x" }, (id) => ids.push(id));
    updateInjury(deps, { injuryId: 1, description: "Ya solo molesta al correr" }, (id) => ids.push(id));
    expect(ids).toEqual([1]);
  });
});

describe("list_injuries", () => {
  it("lists the active ones, and the resolved ones only when asked", () => {
    const { deps } = physioFixture();
    recordInjury(deps, shoulder);
    recordInjury(deps, knee);
    updateInjury(deps, { injuryId: 1, resolved: true, resolvedOn: "2026-01-14" });
    const active = listInjuries(deps, {});
    expect(active).toMatchObject({ ok: true, injuries: [{ id: 2, zone: "Rodilla izquierda", status: "active" }] });
    expect(active.ok && active.injuries).toHaveLength(1);
    const all = listInjuries(deps, { includeResolved: true });
    expect(all).toMatchObject({
      ok: true,
      injuries: [
        { id: 1, status: "resolved", resolvedOn: "2026-01-14" },
        { id: 2, status: "active", restrictionsConfirmed: false, restrictionsText: "evitar: impacto y saltos" },
      ],
    });
  });

  it("says when there are none", () => {
    const { deps } = physioFixture();
    expect(listInjuries(deps, undefined)).toEqual({ ok: true, injuries: [] });
  });
});

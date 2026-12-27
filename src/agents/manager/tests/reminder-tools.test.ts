import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { quietHours } from "../../../scheduler/scheduler.ts";
import { openDatabase } from "../../../storage/db.ts";
import { proactiveStores } from "../../../../tests/helpers/team.ts";
import { deleteReminder, listReminders, setQuietHours, setReminder, type ReminderToolDeps } from "../tools/reminders.ts";

let deps: ReminderToolDeps;
beforeEach(() => {
  const { reminders, settings } = proactiveStores(openDatabase(":memory:"), 111111111);
  deps = { reminders, settings, logger: createLogger("error", () => {}), timezone: "Europe/Madrid", turnStartedAt: new Date("2026-01-15T12:00:00Z") };
});

describe("set_reminder", () => {
  it("creates one, every day unless told otherwise", () => {
    expect(setReminder(deps, { type: "workout", time: "18:00" })).toMatchObject({ ok: true, reminder: { type: "workout", when: "los días de entreno a las 18:00" } });
    expect(setReminder(deps, { type: "meal", time: "14:00", days: ["sat", "mon"], text: "A comer" })).toMatchObject({
      ok: true, reminder: { when: "los lunes y sábados a las 14:00", text: "A comer" },
    });
    expect(listReminders(deps)).toMatchObject({ ok: true, reminders: [{ id: 1 }, { id: 2 }], paused: false, quietHours: { from: "22:00", to: "08:00" } });
  });

  it("changes one by its id, and does not repeat the same one", () => {
    setReminder(deps, { type: "meal", time: "14:00", text: "A comer" });
    expect(setReminder(deps, { id: 1, type: "meal", time: "15:00" })).toMatchObject({ ok: true, reminder: { id: 1, text: "A comer", when: "todos los días a las 15:00" } });
    expect(setReminder(deps, { type: "meal", time: "15:00" })).toMatchObject({ ok: true, reminder: { id: 1 } });
    expect(deps.reminders.list()).toHaveLength(1);
    expect(setReminder(deps, { id: 9, type: "meal", time: "15:00" })).toMatchObject({ ok: false });
  });

  it("in the quiet hours, only if the user asked for that time", () => {
    expect(setReminder(deps, { type: "workout", time: "07:30" })).toMatchObject({ ok: false, error: expect.stringMatching(/22:00 a 08:00/) });
    expect(setReminder(deps, { type: "workout", time: "07:30", userAskedForThisTime: true })).toMatchObject({ ok: true });
    expect(deps.reminders.list()[0]?.ignoreQuiet).toBe(true);
  });

  it("moves the check-in instead of adding another, always once a week", () => {
    deps.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false });
    expect(setReminder(deps, { type: "checkin", time: "10:00", days: ["mon"] })).toMatchObject({ ok: true, reminder: { id: 1, when: "los lunes a las 10:00" } });
    expect(setReminder(deps, { type: "checkin", time: "10:00", days: ["mon", "tue"] })).toMatchObject({ ok: false });
    expect(setReminder(deps, { type: "checkin", time: "11:00" })).toMatchObject({ ok: true, reminder: { when: "los lunes a las 11:00" } });
    expect(deps.reminders.list()).toHaveLength(1);
  });

  it("changes how often the report and the question of the day come, instead of adding another", () => {
    deps.reminders.ensureDefaults();
    expect(setReminder(deps, { type: "report", days: ["mon"] })).toMatchObject({ ok: true, reminder: { when: "los lunes a las 09:00" } });
    expect(setReminder(deps, { type: "report", monthDay: "last", time: "20:00" })).toMatchObject({ ok: true, reminder: { when: "el último día de cada mes a las 20:00" } });
    expect(setReminder(deps, { type: "report", days: ["mon", "thu"] })).toMatchObject({ ok: false, error: expect.stringMatching(/semanal o mensual/) });
    expect(setReminder(deps, { type: "log", days: ["sun"] })).toMatchObject({ ok: true, reminder: { when: "los domingos a las 21:30" } });
    expect(setReminder(deps, { type: "log", monthDay: 1 })).toMatchObject({ ok: true, reminder: { when: "el día 1 de cada mes a las 21:30" } });
    expect(deps.reminders.list()).toHaveLength(3);
    expect(setReminder(deps, { type: "meal", time: "14:00", monthDay: 1 })).toMatchObject({ ok: false });
    expect(setReminder(deps, { type: "meal" })).toMatchObject({ ok: false, error: expect.stringMatching(/hora/) });
  });

  it("refuses what is not a reminder", () => {
    for (const input of [{ type: "agua", time: "10:00" }, { type: "meal", time: "25:00" }, { type: "meal", time: "10:00", days: [] }]) {
      expect(setReminder(deps, input)).toMatchObject({ ok: false });
    }
    expect(deps.reminders.list()).toEqual([]);
  });
});

describe("the rest", () => {
  it("deletes a reminder, and turns off the check-in", () => {
    deps.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false });
    setReminder(deps, { type: "meal", time: "14:00" });
    expect(deleteReminder(deps, { id: 2 })).toMatchObject({ ok: true });
    expect(deleteReminder(deps, { id: 2 })).toMatchObject({ ok: false });
    expect(deleteReminder(deps, { id: 1 })).toMatchObject({ ok: true });
    expect(listReminders(deps)).toMatchObject({ reminders: [{ type: "checkin", active: false }] });
  });

  it("changes the quiet hours and names the reminders they silence", () => {
    setReminder(deps, { type: "meal", time: "21:00" });
    expect(setQuietHours(deps, { from: "20:30", to: "07:00" })).toMatchObject({ ok: true, silenced: [{ id: 1 }] });
    expect(quietHours(deps.settings)).toEqual({ from: "20:30", to: "07:00" });
    expect(setQuietHours(deps, { from: "8", to: "07:00" })).toMatchObject({ ok: false });
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { remindersText } from "../../../scheduler/describe.ts";
import { createScheduler } from "../../../scheduler/scheduler.ts";
import { SerialQueue } from "../../../queue.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MealsRepo } from "../../../storage/repos/meals-repo.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { PlansRepo } from "../../../storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../../storage/repos/profile-repo.ts";
import { WorkoutsRepo } from "../../../storage/repos/workouts-repo.ts";
import { proactiveStores } from "../../../../tests/helpers/team.ts";
import { moveCheckin } from "../tools/move-checkin.ts";
import { listReminders } from "../tools/reminders.ts";

const USER_ID = 111111111;
const logger = createLogger("error", () => {});
let base: ReturnType<typeof setup>;
let sent: string[];

function setup() {
  const db = openDatabase(":memory:");
  return {
    ...proactiveStores(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    meals: new MealsRepo(db, USER_ID),
    profiles: new ProfileRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    timezone: "Europe/Madrid",
    logger,
  };
}

beforeEach(() => {
  base = setup();
  sent = [];
  base.profiles.save({
    goal: "Ganar fuerza", sex: "F", birthDate: "1992-04-10", heightCm: 168, weightKg: 61, activityLevel: "moderate",
    experience: "beginner", trainingDays: ["mon", "thu"], equipment: ["mancuernas"], foodPreferences: ["legumbres"],
    foodExclusions: [], weeklyFoodBudgetEur: 60, hasDietedBefore: false,
  });
  base.reminders.save({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, text: null, ignoreQuiet: false }, new Date("2026-01-12T12:00:00Z"));
});

// Thursday 15 January 2026, 13:00 in Madrid; the weekly check-in is due on Sunday 18 at 9:00.
const THURSDAY = "2026-01-15T12:00:00Z";
const move = (input: object, iso = THURSDAY) => moveCheckin({ ...base, turnStartedAt: new Date(iso) }, input);
const tickAt = (iso: string) =>
  createScheduler({ proposals: { delivered: () => {} }, ...base, reports: async () => ({ text: "", documents: [] }), queue: new SerialQueue(), now: () => new Date(iso), send: async ({ text }) => void sent.push(text) }).tick();

describe("move_checkin", () => {
  it("does it now and skips the next weekly one, only that one", async () => {
    // Four days before: the rule of the recent check-in does not cover it.
    const result = move({}, "2026-01-14T12:00:00Z");
    expect(result).toMatchObject({ ok: true, opened: true, skipped: "domingo 18", message: expect.stringMatching(/^Toca el check-in semanal/) });
    const { id } = base.checkins.current()!;
    base.checkins.recordAnswers(id, { energy: 4 }, null);
    base.checkins.complete(id, { summary: "s", adjustments: [], planIds: [] }, new Date("2026-01-14T12:05:00Z"));
    await tickAt("2026-01-18T08:00:10Z");
    expect(sent).toEqual([]);
    await tickAt("2026-01-25T08:00:10Z");
    expect(sent).toEqual([expect.stringContaining("Toca el check-in semanal")]);
  });

  it("asking again repeats the questions, without skipping another week", async () => {
    move({});
    expect(move({})).toMatchObject({ ok: true, opened: true, skipped: null, message: expect.stringMatching(/check-in/) });
    await tickAt("2026-01-25T08:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("moves it to an earlier day: it comes then, once, and not on Sunday", async () => {
    expect(move({ date: "2026-01-16", time: "18:00" })).toMatchObject({ ok: true, opened: false, when: "viernes 16 a las 18:00", skipped: "domingo 18" });
    expect(remindersText(base.reminders, base.settings, new Date(THURSDAY), "Europe/Madrid")).toContain("el próximo, el viernes 16 a las 18:00");
    expect(listReminders({ ...base, turnStartedAt: new Date(THURSDAY) })).toMatchObject({ checkinMovedTo: "viernes 16 a las 18:00" });
    await tickAt("2026-01-16T16:59:50Z");
    expect(sent).toEqual([]);
    for (const iso of ["2026-01-16T17:00:10Z", "2026-01-16T17:00:40Z", "2026-01-18T08:00:10Z"]) await tickAt(iso);
    expect(sent).toHaveLength(1);
    expect(remindersText(base.reminders, base.settings, new Date("2026-01-18T09:00:00Z"), "Europe/Madrid")).not.toContain("el próximo");
    await tickAt("2026-01-25T08:00:10Z");
    expect(sent).toHaveLength(2);
  });

  it("moves it to a later day, and the usual time is taken when none is given", async () => {
    expect(move({ date: "2026-01-20" })).toMatchObject({ ok: true, when: "martes 20 a las 09:00", skipped: "domingo 18" });
    await tickAt("2026-01-18T08:00:10Z");
    expect(sent).toEqual([]);
    // Changed again while it waits: the same week is still the one moved.
    expect(move({ date: "2026-01-19" }, "2026-01-18T12:00:00Z")).toMatchObject({ ok: true, skipped: "domingo 18" });
    await tickAt("2026-01-19T08:00:10Z");
    await tickAt("2026-01-20T08:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("can be put back on its day", async () => {
    move({ date: "2026-01-16", time: "18:00" });
    expect(move({ date: "2026-01-18" })).toMatchObject({ ok: true, when: "domingo 18 a las 09:00" });
    await tickAt("2026-01-16T17:00:10Z");
    await tickAt("2026-01-18T08:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("in the quiet hours, only if the user asked for that time", async () => {
    expect(move({ date: "2026-01-16", time: "07:00" })).toMatchObject({ ok: false, error: expect.stringMatching(/22:00 a 08:00/) });
    expect(move({ date: "2026-01-16", time: "07:00", userAskedForThisTime: true })).toMatchObject({ ok: true });
    await tickAt("2026-01-16T06:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("refuses the past, the day of the following one, a date that does not exist and what would never arrive", () => {
    for (const input of [{ date: "2026-01-14" }, { date: "2026-01-15", time: "12:00" }, { date: "2026-01-25" }, { date: "2026-02-30" }, { date: "el viernes" }, { time: "25:00" }]) {
      expect(move(input), JSON.stringify(input)).toMatchObject({ ok: false });
    }
    base.settings.set("proactive_paused", THURSDAY);
    expect(move({ date: "2026-01-16" })).toMatchObject({ ok: false, error: expect.stringMatching(/pausa/) });
    base.settings.delete("proactive_paused");
    base.reminders.delete(1);
    expect(move({ date: "2026-01-16" })).toMatchObject({ ok: false, error: expect.stringMatching(/desactivado/) });
    // By hand it still works: nothing to skip.
    expect(move({})).toMatchObject({ ok: true, opened: true, skipped: null });
  });

  it("waits for the profile", () => {
    base.profiles.save({ goal: "Ganar fuerza" });
    expect(move({})).toMatchObject({ ok: false, error: expect.stringMatching(/perfil/) });
    expect(base.checkins.current()).toBeNull();
  });
});

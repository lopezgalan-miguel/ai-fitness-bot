import { beforeEach, describe, expect, it } from "vitest";
import type { OutgoingMessage } from "../../src/channels/channel.ts";
import type { Profile } from "../../src/domain/profile.ts";
import { createLogger } from "../../src/logger.ts";
import { SerialQueue } from "../../src/queue.ts";
import { createScheduler, PAUSE_SETTING, type SchedulerDeps } from "../../src/scheduler/scheduler.ts";
import { openDatabase } from "../../src/storage/db.ts";
import { CheckinsRepo } from "../../src/storage/repos/checkins-repo.ts";
import { ExercisesRepo } from "../../src/storage/repos/exercises-repo.ts";
import { DayMarksRepo } from "../../src/storage/repos/day-marks-repo.ts";
import { BODY_PAUSE_SETTING } from "../../src/progress/record.ts";
import { MealsRepo } from "../../src/storage/repos/meals-repo.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { RemindersRepo, type ReminderInput } from "../../src/storage/repos/reminders-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { WorkoutsRepo } from "../../src/storage/repos/workouts-repo.ts";

const USER_ID = 111111111;
const ALL = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
/** Fictitious, complete profile. */
const complete: Profile = {
  goal: "Ganar fuerza", sex: "F", birthDate: "1992-04-10", heightCm: 168, weightKg: 61, activityLevel: "moderate",
  experience: "beginner", trainingDays: ["mon", "thu"], equipment: ["mancuernas"], foodPreferences: ["legumbres"],
  foodExclusions: [], weeklyFoodBudgetEur: 60, hasDietedBefore: false,
};
const activity = { type: "Kárate", durationMin: 60, intensity: "moderate" as const };
const routine = (days: object[], extra: object = {}) => ({ plan: { days, progression: "p", ...extra }, phase: "Fase", startedOn: "2026-01-01" });
const meal = (iso: string, kcal: number) => ({
  description: "Arroz", eatenAt: new Date(iso), items: [], totals: { kcal, proteinG: 50, carbsG: 10, fatG: 5 }, origin: "text" as const, confidence: "high" as const,
});

let deps: SchedulerDeps & { reminders: RemindersRepo; messages: MessageRepo };
let sent: string[];
let files: string[];
let fail: boolean;
let clock: Date;
let lines: string[];

beforeEach(() => {
  const db = openDatabase(":memory:");
  sent = [];
  files = [];
  lines = [];
  fail = false;
  // Thursday 15 January 2026, 13:00 in Madrid.
  clock = new Date("2026-01-15T12:00:00Z");
  deps = {
    reminders: new RemindersRepo(db, USER_ID),
    checkins: new CheckinsRepo(db, USER_ID),
    plans: new PlansRepo(db, USER_ID),
    workouts: new WorkoutsRepo(db, USER_ID),
    meals: new MealsRepo(db, USER_ID),
    profiles: new ProfileRepo(db, USER_ID),
    settings: new SettingsRepo(db, USER_ID),
    messages: new MessageRepo(db, USER_ID),
    marks: new DayMarksRepo(db, USER_ID),
    reports: async ({ from, to }) => ({ text: `Informe ${from} ${to}`, documents: [{ name: "informe.pdf", content: new Uint8Array([1]) }] }),
    queue: new SerialQueue(),
    proposals: { delivered: () => {} },
    timezone: "Europe/Madrid",
    now: () => clock,
    logger: createLogger("info", (line) => lines.push(line)),
    send: async (message: OutgoingMessage) => {
      if (fail) throw new Error("sin red");
      sent.push(message.text);
      files.push(...(message.documents ?? []).map((d) => d.name));
    },
  };
  deps.profiles.save(complete);
});

const add = (input: Partial<ReminderInput> & { time?: string }) =>
  deps.reminders.save(
    { type: "meal", text: null, ignoreQuiet: false, schedule: { time: input.time ?? "14:00", days: [...ALL] }, ...input },
    clock,
  );
/** Runs a tick at an instant, as after a restart: a new scheduler over the same database. */
const tickAt = async (iso: string) => {
  clock = new Date(iso);
  await createScheduler(deps).tick();
};

describe("reminders", () => {
  it("arrive at their time in Madrid, once, and survive a restart", async () => {
    add({ text: "Hora de comer" });
    await tickAt("2026-01-15T12:59:59Z");
    expect(sent).toEqual([]);
    await tickAt("2026-01-15T13:00:10Z");
    await tickAt("2026-01-15T13:00:40Z");
    expect(sent).toEqual(["🥗 Dietista\nHora de comer"]);
    await tickAt("2026-01-16T13:00:10Z");
    expect(sent).toHaveLength(2);
    // The manager knows what was sent, after a user turn as the history needs.
    expect(deps.messages.unsummarized().slice(0, 2).map((m) => [m.role, m.message.content])).toEqual([
      ["user", "[Aviso automático: recordatorio de comida]"],
      ["assistant", "Hora de comer"],
    ]);
  });

  it("missed for more than five minutes are dropped, not sent late", async () => {
    add({});
    await tickAt("2026-01-15T13:04:50Z");
    expect(sent).toHaveLength(1);
    await tickAt("2026-01-16T13:05:10Z");
    await tickAt("2026-01-16T13:05:40Z");
    expect(sent).toHaveLength(1);
  });

  it("try again within the margin if the message could not be sent", async () => {
    add({});
    fail = true;
    await tickAt("2026-01-15T13:00:10Z");
    expect(deps.messages.unsummarized()).toEqual([]);
    fail = false;
    await tickAt("2026-01-15T13:00:40Z");
    expect(sent).toHaveLength(1);
    expect(lines.join("")).not.toContain("Hora");
  });

  it("fallen due during a long turn go out after it, although the margin is over", async () => {
    add({});
    let finish = () => {};
    const turn = deps.queue.run(() => new Promise<void>((resolve) => (finish = resolve)));
    const scheduler = createScheduler(deps);
    clock = new Date("2026-01-15T13:00:10Z");
    const first = scheduler.tick();
    clock = new Date("2026-01-15T13:06:10Z");
    const second = scheduler.tick();
    await new Promise((resolve) => setImmediate(resolve));
    expect(sent).toEqual([]);
    finish();
    await Promise.all([turn, first, second]);
    expect(sent).toHaveLength(1);
  });

  it("changed, turned off or deleted in the turn that was running do not go out at the old time", async () => {
    const input = (time: string): ReminderInput => ({ type: "meal", text: null, ignoreQuiet: false, schedule: { time, days: [...ALL] } });
    const turnStart = new Date("2026-01-15T12:59:50Z");
    for (const change of [
      (id: number) => deps.reminders.update(id, input("15:00"), turnStart),
      (id: number) => deps.reminders.markRun(id, new Date("2026-01-15T13:00:00Z")),
      (id: number) => void deps.reminders.delete(id),
    ]) {
      const { id } = deps.reminders.save(input("14:00"), turnStart);
      let finish = () => {};
      const turn = deps.queue.run(() => new Promise<void>((resolve) => (finish = resolve)));
      clock = new Date("2026-01-15T13:00:10Z");
      const tick = createScheduler(deps).tick();
      await new Promise((resolve) => setImmediate(resolve));
      change(id);
      finish();
      await Promise.all([turn, tick]);
      expect(sent).toEqual([]);
      deps.reminders.delete(id);
    }
  });

  it("stopping waits for a message on its way, so it is recorded", async () => {
    const { id } = add({});
    let arrive = () => {};
    const scheduler = createScheduler({ ...deps, send: () => new Promise<void>((resolve) => (arrive = resolve)) });
    clock = new Date("2026-01-15T13:00:10Z");
    void scheduler.tick();
    await new Promise((resolve) => setImmediate(resolve));
    const stopping = scheduler.stop();
    arrive();
    await stopping;
    expect(deps.reminders.get(id)?.since).toBe("2026-01-15T13:00:00.000Z");
  });

  it("respect the quiet hours unless the user asked for that time", async () => {
    add({ time: "23:00", text: "callado" });
    add({ time: "23:00", text: "pedido", ignoreQuiet: true });
    await tickAt("2026-01-15T22:00:10Z");
    expect(sent).toEqual(["🥗 Dietista\npedido"]);
    await tickAt("2026-01-16T07:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("stop with the pause, and what fell due in it does not arrive afterwards", async () => {
    add({});
    deps.settings.set(PAUSE_SETTING, clock.toISOString());
    await tickAt("2026-01-15T13:00:10Z");
    deps.settings.delete(PAUSE_SETTING);
    await tickAt("2026-01-15T13:01:00Z");
    expect(sent).toEqual([]);
  });

  it("send nothing once stopped", async () => {
    add({});
    const scheduler = createScheduler(deps);
    await scheduler.stop();
    clock = new Date("2026-01-15T13:00:10Z");
    await scheduler.tick();
    expect(sent).toEqual([]);
  });
});

describe("workout reminder", () => {
  const activate = (content: object) => deps.plans.activate(deps.plans.saveDraft("training", content, "r", clock).id, clock);

  it("brings today's session, and nothing on a rest day or once trained", async () => {
    activate(routine([{ name: "Torso", weekday: "thu", exercises: [], activity }, { name: "Pierna", weekday: "sat", exercises: [], activity }]));
    add({ type: "workout", time: "18:00" });
    await tickAt("2026-01-15T17:00:10Z");
    expect(sent).toEqual([expect.stringMatching(/^🏋️ Entrenador\nHoy, jueves, toca Torso/)]);
    await tickAt("2026-01-16T17:00:10Z");
    deps.workouts.logActivity({ date: "2026-01-17", ...activity });
    await tickAt("2026-01-17T17:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("with a rotation, follows the training days of the profile", async () => {
    activate(routine([{ name: "A", exercises: [], activity }], { sessionsPerWeek: 2 }));
    add({ type: "workout", time: "18:00" });
    await tickAt("2026-01-15T17:00:10Z");
    await tickAt("2026-01-16T17:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("without a routine there is nothing to remind", async () => {
    add({ type: "workout", time: "18:00" });
    await tickAt("2026-01-15T17:00:10Z");
    expect(sent).toEqual([]);
  });
});

describe("log reminder", () => {
  it("says only what is missing, and nothing if all is logged", async () => {
    deps.plans.activate(deps.plans.saveDraft("training", routine([{ name: "Torso", weekday: "thu", exercises: [], activity }]), "r", clock).id, clock);
    const pending = deps.meals.savePending(meal("2026-01-15T12:30:00Z", 500), clock);
    add({ type: "log", time: "21:00" });
    await tickAt("2026-01-15T20:00:10Z");
    expect(sent).toEqual([expect.stringMatching(/Torso[\s\S]*Arroz/)]);
    deps.meals.confirm(pending.id);
    // Friday: rest day and a meal confirmed.
    deps.meals.confirm(deps.meals.savePending(meal("2026-01-16T12:30:00Z", 500), clock).id);
    await tickAt("2026-01-16T20:00:10Z");
    expect(sent).toHaveLength(1);
  });

  it("the pending meals it asks about count as shown in the main chat, once sent", async () => {
    const shown: unknown[] = [];
    deps.proposals = { delivered: (chat, refs) => void shown.push([chat, refs]) };
    const { id } = deps.meals.savePending(meal("2026-01-15T12:30:00Z", 500), clock);
    add({ type: "log", time: "21:00" });
    fail = true;
    await tickAt("2026-01-15T20:00:10Z");
    expect(shown).toEqual([]);
    fail = false;
    await tickAt("2026-01-15T20:00:40Z");
    expect(shown).toEqual([["manager", [{ kind: "meal", id }]]]);
  });

  it("a meal pending from another day does not hide that today has none", async () => {
    deps.meals.savePending(meal("2026-01-14T12:30:00Z", 500), clock);
    add({ type: "log", time: "21:00" });
    await tickAt("2026-01-15T20:00:10Z");
    expect(sent).toEqual([expect.stringMatching(/de ayer, miércoles 14: Arroz[\s\S]*Las comidas de hoy/)]);
  });
});

describe("question of the day", () => {
  const typed = (type: "breakfast" | "lunch" | "dinner", iso: string) => deps.meals.confirm(deps.meals.savePending({ ...meal(iso, 500), type }, clock).id);

  it("asks for the main meals without a log, until the user says there are no more", async () => {
    typed("breakfast", "2026-01-16T08:00:00Z");
    typed("lunch", "2026-01-16T13:00:00Z");
    add({ type: "log", time: "21:30" });
    // Friday: not a training day.
    await tickAt("2026-01-16T20:30:10Z");
    expect(sent).toEqual([expect.stringMatching(/falta la cena/)]);
    expect(sent[0]).not.toContain("entreno");
    deps.marks.set("2026-01-19", "meals_closed");
    deps.marks.set("2026-01-19", "no_training");
    await tickAt("2026-01-19T20:30:10Z");
    expect(sent).toHaveLength(1);
  });

  it("without a routine, asks for the training on the days of the profile", async () => {
    for (const type of ["breakfast", "lunch", "dinner"] as const) typed(type, "2026-01-15T12:00:00Z");
    add({ type: "log", time: "21:30" });
    await tickAt("2026-01-15T20:30:10Z");
    expect(sent).toEqual([expect.stringMatching(/entreno de hoy/)]);
  });

  it("once a week, goes over the last seven days", async () => {
    typed("lunch", "2026-01-13T12:00:00Z");
    add({ type: "log", schedule: { time: "21:30", days: ["thu"] } });
    // From Friday 9 to Thursday 15; training on Monday 12 and Thursday 15.
    await tickAt("2026-01-15T20:30:10Z");
    expect(sent[0]).toContain("viernes 9");
    expect(sent[0]).not.toContain("martes 13");
    expect(sent[0]).toMatch(/entreno[^\n]*lunes 12 y jueves 15/i);
  });

  it("does not ask for meals while the tracking is paused for health", async () => {
    deps.settings.set(BODY_PAUSE_SETTING, "1");
    add({ type: "log", time: "21:30" });
    await tickAt("2026-01-16T20:30:10Z");
    expect(sent).toEqual([]);
  });
});

describe("report", () => {
  it("arrives on the first of the month with the month before, once, also after a long stop", async () => {
    clock = new Date("2025-12-20T12:00:00Z");
    add({ type: "report", schedule: { time: "09:00", days: [], monthDay: 1 } });
    await tickAt("2026-01-01T07:59:50Z");
    expect(sent).toEqual([]);
    await tickAt("2026-01-01T15:00:00Z");
    await tickAt("2026-01-01T15:00:30Z");
    expect(sent).toEqual(["🧭 Manager\nInforme 2025-12-01 2025-12-31"]);
    expect(files).toEqual(["informe.pdf"]);
  });

  it("is tried again if it could not be prepared", async () => {
    clock = new Date("2025-12-20T12:00:00Z");
    add({ type: "report", schedule: { time: "09:00", days: [], monthDay: 1 } });
    const { reports } = deps;
    deps.reports = async () => { throw new Error("sin memoria"); };
    await tickAt("2026-01-01T08:00:10Z");
    expect(sent).toEqual([]);
    deps.reports = reports;
    await tickAt("2026-01-01T08:00:40Z");
    expect(sent).toHaveLength(1);
  });

  it("does not go out without anything to tell", async () => {
    clock = new Date("2025-12-20T12:00:00Z");
    add({ type: "report", schedule: { time: "09:00", days: [], monthDay: 1 } });
    deps.reports = async () => ({ text: "nada", documents: [] });
    await tickAt("2026-01-01T08:00:10Z");
    expect(sent).toEqual([]);
  });
});

describe("weekly check-in", () => {
  beforeEach(() => void add({ type: "checkin", schedule: { time: "09:00", days: ["sun"] } }));

  it("arrives on Sunday at nine with the figures of the last seven full days", async () => {
    deps.plans.activate(deps.plans.saveDraft("training", routine([{ name: "Torso", weekday: "mon", exercises: [], activity }, { name: "Pierna", weekday: "thu", exercises: [], activity }]), "r", clock).id, clock);
    deps.workouts.logActivity({ date: "2026-01-12", ...activity });
    deps.workouts.logActivity({ date: "2026-01-10", ...activity });
    deps.meals.confirm(deps.meals.savePending(meal("2026-01-13T12:30:00Z", 1500), clock).id);
    await tickAt("2026-01-18T08:00:10Z");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain("🧭 Manager\n");
    expect(sent[0]).toContain("Entrenos: 1 de 2 previstos");
    expect(sent[0]).toContain("1500 kcal");
    for (const asked of ["peso", "dieta", "energía", "hambre", "sueño", "molestias"]) expect(sent[0]).toContain(asked);
    expect(deps.checkins.current()).toMatchObject({ date: "2026-01-18", status: "asked", week: { from: "2026-01-11", to: "2026-01-17", activities: 1, plannedSessions: 2 } });
  });

  it("counts a workout logged in several messages once", async () => {
    const db = openDatabase(":memory:");
    deps.workouts = new WorkoutsRepo(db, USER_ID);
    const exercise = new ExercisesRepo(db, USER_ID).add({
      name: "Sentadilla", muscleGroup: "quads", aliases: [], secondaryGroups: [], patterns: [], equipment: "barbell",
    });
    const set = { exerciseId: exercise.id, setNumber: 1, reps: 8, loadKg: 60, rir: null };
    deps.workouts.logSession({ date: "2026-01-12", routineDay: null, notes: null, sets: [set] });
    deps.workouts.logSession({ date: "2026-01-12", routineDay: null, notes: null, sets: [set] });
    await tickAt("2026-01-18T08:00:10Z");
    expect(deps.checkins.current()).toMatchObject({ week: { strengthSessions: 1 } });
  });

  it("is recovered up to 48 hours later, once the quiet hours are over", async () => {
    await tickAt("2026-01-18T22:30:00Z"); // Sunday 23:30, back from a crash
    expect(sent).toEqual([]);
    await tickAt("2026-01-19T07:00:10Z"); // Monday 8:00
    await tickAt("2026-01-19T07:01:10Z");
    expect(sent).toHaveLength(1);
    await tickAt("2026-01-27T08:01:00Z"); // two days and a minute after the next one
    expect(sent).toHaveLength(1);
  });

  it("does not leave open check-ins behind when it cannot be sent", async () => {
    fail = true;
    await tickAt("2026-01-18T08:00:10Z");
    await tickAt("2026-01-18T09:00:10Z");
    expect(deps.checkins.current()).toBeNull();
    fail = false;
    await tickAt("2026-01-18T09:30:10Z");
    expect(sent).toHaveLength(1);
    expect(lines.filter((l) => l.includes("proactive_send_failed"))).toHaveLength(2);
  });

  it("does not throw away one answered but not closed: it asks to finish it", async () => {
    const week = { from: "2026-01-10", to: "2026-01-16", strengthSessions: 0, activities: 0, plannedSessions: null, meals: null, target: null };
    const id = deps.checkins.open("2026-01-17", week);
    deps.checkins.recordAnswers(id, { weightKg: 61 }, null);
    await tickAt("2026-01-18T08:00:10Z");
    await tickAt("2026-01-18T08:00:40Z");
    expect(sent).toEqual([expect.stringMatching(/a medias/)]);
    expect(deps.checkins.current()).toMatchObject({ id, status: "answered" });
  });

  it("does not come if one was finished in the last three days, or the profile is incomplete", async () => {
    const week = { from: "2026-01-09", to: "2026-01-15", strengthSessions: 0, activities: 0, plannedSessions: null, meals: null, target: null };
    const id = deps.checkins.open("2026-01-16", week);
    deps.checkins.recordAnswers(id, { weightKg: 61 }, null);
    deps.checkins.complete(id, { summary: "s", adjustments: [], planIds: [] });
    await tickAt("2026-01-18T08:00:10Z");
    deps.profiles.save({ goal: "Ganar fuerza" });
    await tickAt("2026-01-25T08:00:10Z");
    expect(sent).toEqual([]);
  });
});

import { beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { CheckinsRepo } from "../../src/storage/repos/checkins-repo.ts";
import { RemindersRepo } from "../../src/storage/repos/reminders-repo.ts";

const USER_ID = 111111111;
const OTHER = 333333333;
const at = (iso: string) => new Date(iso);
let db: ReturnType<typeof openDatabase>;
beforeEach(() => {
  db = openDatabase(":memory:");
});

describe("RemindersRepo", () => {
  const lunch = { type: "meal" as const, schedule: { time: "14:00", days: ["mon" as const, "tue" as const] }, text: "Come", ignoreQuiet: false };

  it("saves, changes and deletes a user's reminders", () => {
    const repo = new RemindersRepo(db, USER_ID);
    const saved = repo.save(lunch, at("2026-01-15T10:00:00Z"));
    expect(repo.list()).toEqual([{ id: saved.id, ...lunch, active: true, since: "2026-01-15T10:00:00.000Z" }]);
    expect(new RemindersRepo(db, OTHER).list()).toEqual([]);
    expect(new RemindersRepo(db, OTHER).delete(saved.id)).toBe(false);
    // A change counts from now on: moving it to an earlier time does not send it at once.
    repo.update(saved.id, { ...lunch, text: null }, at("2026-01-15T12:00:00Z"));
    expect(repo.get(saved.id)).toMatchObject({ text: null, since: "2026-01-15T12:00:00.000Z" });
    repo.markRun(saved.id, at("2026-01-19T13:00:00Z"));
    expect(repo.get(saved.id)?.since).toBe("2026-01-19T13:00:00.000Z");
    expect(repo.delete(saved.id)).toBe(true);
    expect(repo.list()).toEqual([]);
  });

  it("creates the weekly check-in once: turned off, it does not come back on a restart", () => {
    const repo = new RemindersRepo(db, USER_ID);
    repo.ensureDefaults(at("2026-01-15T10:00:00Z"));
    repo.ensureDefaults(at("2026-01-16T10:00:00Z"));
    const [checkin] = repo.list();
    expect(repo.list().filter((r) => r.type === "checkin")).toHaveLength(1);
    expect(checkin).toMatchObject({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, active: true, since: "2026-01-15T10:00:00.000Z" });
    expect(repo.delete(checkin!.id)).toBe(true);
    repo.ensureDefaults(at("2026-01-17T10:00:00Z"));
    expect(repo.list().filter((r) => r.type === "checkin")).toEqual([expect.objectContaining({ active: false })]);
  });
});

describe("default reminders", () => {
  it("brings the monthly report and the daily question once; turned off, they stay off", () => {
    const repo = new RemindersRepo(db, USER_ID);
    repo.ensureDefaults(at("2026-01-15T10:00:00Z"));
    repo.ensureDefaults(at("2026-01-16T10:00:00Z"));
    expect(repo.list()).toEqual([
      expect.objectContaining({ type: "checkin", schedule: { time: "09:00", days: ["sun"] } }),
      expect.objectContaining({ type: "report", schedule: { time: "09:00", days: [], monthDay: 1 }, active: true }),
      expect.objectContaining({ type: "log", schedule: { time: "21:30", days: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] }, active: true }),
    ]);
    for (const { id } of repo.list()) expect(repo.delete(id)).toBe(true);
    repo.ensureDefaults(at("2026-01-17T10:00:00Z"));
    expect(repo.list().map((r) => r.active)).toEqual([false, false, false]);
  });

  it("does not add a question to one the user already had", () => {
    const repo = new RemindersRepo(db, USER_ID);
    repo.save({ type: "log", schedule: { time: "20:00", days: ["sun"] }, text: null, ignoreQuiet: false });
    repo.ensureDefaults();
    expect(repo.list().filter((r) => r.type === "log")).toHaveLength(1);
  });
});

describe("CheckinsRepo", () => {
  const week = { from: "2026-01-11", to: "2026-01-17", strengthSessions: 2, activities: 1, plannedSessions: 3, meals: null, target: null };
  const evaluation = { goalId: 1, status: "at_risk" as const, weeklyRatePct: 0.4, reasons: ["r"] };

  it("goes from asked to answered to done", () => {
    const repo = new CheckinsRepo(db, USER_ID);
    const id = repo.open("2026-01-18", week, at("2026-01-18T08:00:00Z"));
    expect(repo.current()).toMatchObject({ id, date: "2026-01-18", status: "asked", week, answers: null });
    repo.recordAnswers(id, { weightKg: 78.4 }, evaluation, at("2026-01-18T09:00:00Z"));
    expect(repo.current()).toMatchObject({ status: "answered", answers: { weightKg: 78.4 }, evaluation });
    repo.complete(id, { summary: "Buena semana", adjustments: [{ area: "diet", change: "Menos kcal" }], planIds: [3] }, at("2026-01-18T09:01:00Z"));
    expect(repo.current()).toBeNull();
    expect(repo.recent(5)).toEqual([expect.objectContaining({ id, status: "done", summary: "Buena semana", planIds: [3] })]);
    expect(new CheckinsRepo(db, OTHER).recent(5)).toEqual([]);
  });

  it("a new one leaves the unanswered one behind", () => {
    const repo = new CheckinsRepo(db, USER_ID);
    repo.open("2026-01-11", week, at("2026-01-11T08:00:00Z"));
    const second = repo.open("2026-01-18", week, at("2026-01-18T08:00:00Z"));
    expect(repo.current()?.id).toBe(second);
    expect(repo.recent(5)).toEqual([]);
  });
});

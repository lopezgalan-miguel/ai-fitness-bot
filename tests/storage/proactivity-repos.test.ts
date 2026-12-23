import { beforeEach, describe, expect, it } from "vitest";
import { BodyProgressSource } from "../../src/progress/body-source.ts";
import { MeasurementsRepo } from "../../src/storage/repos/measurements-repo.ts";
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
    repo.ensureCheckin(at("2026-01-15T10:00:00Z"));
    repo.ensureCheckin(at("2026-01-16T10:00:00Z"));
    const [checkin] = repo.list();
    expect(repo.list()).toHaveLength(1);
    expect(checkin).toMatchObject({ type: "checkin", schedule: { time: "09:00", days: ["sun"] }, active: true, since: "2026-01-15T10:00:00.000Z" });
    expect(repo.delete(checkin!.id)).toBe(true);
    repo.ensureCheckin(at("2026-01-17T10:00:00Z"));
    expect(repo.list()).toEqual([expect.objectContaining({ type: "checkin", active: false })]);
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

  it("gives the weights to the progress source, and only those", async () => {
    const repo = new CheckinsRepo(db, USER_ID);
    for (const [date, weightKg] of [["2026-01-04", 80], ["2026-01-11", undefined], ["2026-01-18", 79.2]] as const) {
      const id = repo.open(date, week, at(`${date}T08:00:00Z`));
      repo.recordAnswers(id, weightKg === undefined ? { energy: 3 } : { weightKg }, null, at(`${date}T09:00:00Z`));
    }
    const progress = new BodyProgressSource(repo, new MeasurementsRepo(db, USER_ID));
    expect(await progress.getLatest()).toEqual({ date: "2026-01-18", weightKg: 79.2 });
    expect(await progress.getHistory(at("2026-01-01T00:00:00Z"), at("2026-01-10T00:00:00Z"))).toEqual([{ date: "2026-01-04", weightKg: 80 }]);
    expect(await new BodyProgressSource(new CheckinsRepo(db, OTHER), new MeasurementsRepo(db, OTHER)).getLatest()).toBeNull();
  });
});

import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { MealsRepo, type MealInput } from "../../src/storage/repos/meals-repo.ts";

const USER_ID = 111111111;
const OTHER = 222222222;
const TZ = "Europe/Madrid";

const meal = (eatenAt: string, kcal = 400): MealInput => ({
  description: "Arroz con pollo",
  eatenAt: new Date(eatenAt),
  items: [{ food: "own:1", name: "Arroz cocido", grams: 150, per100g: { kcal: 130, proteinG: 2.4, carbsG: 28.6, fatG: 0.2 }, estimated: false }],
  totals: { kcal, proteinG: 30, carbsG: 40, fatG: 10 },
  origin: "photo",
  confidence: "medium",
});

describe("MealsRepo", () => {
  it("keeps a meal pending until it is confirmed, and only confirmed meals count", () => {
    const repo = new MealsRepo(openDatabase(":memory:"), USER_ID);
    const saved = repo.savePending(meal("2026-01-15T12:30:00Z"), new Date("2026-01-15T12:31:00Z"));
    expect(saved).toMatchObject({ status: "pending", origin: "photo", confidence: "medium", totals: { kcal: 400 } });
    expect(repo.listPending()[0]?.id).toBe(saved.id);
    expect(repo.listConfirmed("2026-01-15", "2026-01-15", TZ)).toEqual([]);

    repo.confirm(saved.id, new Date("2026-01-15T12:35:00Z"));
    expect(repo.get(saved.id)).toMatchObject({ status: "confirmed", confirmedAt: "2026-01-15T12:35:00.000Z" });
    expect(repo.listPending()).toEqual([]);
    expect(repo.listConfirmed("2026-01-15", "2026-01-15", TZ).map((m) => m.id)).toEqual([saved.id]);
  });

  it("a correction replaces the pending meal and counts as new: the user has to see it again", () => {
    const repo = new MealsRepo(openDatabase(":memory:"), USER_ID);
    const first = repo.savePending(meal("2026-01-15T12:30:00Z"), new Date("2026-01-15T12:31:00Z"));
    const fixed = repo.replacePending(first.id, meal("2026-01-15T12:30:00Z", 350), new Date("2026-01-15T12:40:00Z"));
    expect(fixed).toMatchObject({ id: first.id, createdAt: "2026-01-15T12:40:00.000Z", totals: { kcal: 350 } });
    repo.confirm(first.id, new Date("2026-01-15T12:41:00Z"));
    expect(repo.replacePending(first.id, meal("2026-01-15T12:30:00Z"), new Date())).toBeNull();
  });

  it("groups by the day in Madrid, not in UTC", () => {
    const repo = new MealsRepo(openDatabase(":memory:"), USER_ID);
    // 23:30 UTC on the 15th is 00:30 on the 16th in Madrid (UTC+1 in winter).
    const late = repo.savePending(meal("2026-01-15T23:30:00Z"), new Date("2026-01-15T23:31:00Z"));
    const noon = repo.savePending(meal("2026-01-15T11:00:00Z"), new Date("2026-01-15T11:01:00Z"));
    repo.confirm(late.id, new Date());
    repo.confirm(noon.id, new Date());
    expect(repo.listConfirmed("2026-01-15", "2026-01-15", TZ).map((m) => m.id)).toEqual([noon.id]);
    expect(repo.listConfirmed("2026-01-16", "2026-01-16", TZ).map((m) => m.id)).toEqual([late.id]);
    expect(repo.listConfirmed("2026-01-15", "2026-01-16", TZ).map((m) => m.id)).toEqual([noon.id, late.id]);
  });

  it("discards the pending meals of a failed turn and keeps users apart", () => {
    const db = openDatabase(":memory:");
    const repo = new MealsRepo(db, USER_ID);
    const before = repo.savePending(meal("2026-01-15T08:00:00Z"), new Date("2026-01-15T08:01:00Z"));
    repo.savePending(meal("2026-01-15T12:30:00Z"), new Date("2026-01-15T12:31:00Z"));
    repo.discardPendingSince(new Date("2026-01-15T12:00:00Z"));
    expect(repo.listPending()[0]?.id).toBe(before.id);
    expect(new MealsRepo(db, OTHER).listPending()).toEqual([]);
  });

  it("keeps the type, and a meal from before the types has none", () => {
    const repo = new MealsRepo(openDatabase(":memory:"), USER_ID);
    expect(repo.savePending({ ...meal("2026-01-15T12:30:00Z"), type: "extra" }).type).toBe("extra");
    expect(repo.savePending(meal("2026-01-15T12:30:00Z")).type).toBeNull();
  });

  it("a request to delete a meal in a failed turn is forgotten, and deleting it takes its pending correction", () => {
    const repo = new MealsRepo(openDatabase(":memory:"), USER_ID);
    const { id } = repo.savePending(meal("2026-01-15T12:30:00Z"), new Date("2026-01-15T12:31:00Z"));
    repo.confirm(id);
    repo.requestDeletion(id, new Date("2026-01-15T13:00:00Z"));
    expect(repo.get(id)?.deleteRequestedAt).toBe("2026-01-15T13:00:00.000Z");
    repo.discardPendingSince(new Date("2026-01-15T13:00:00Z"));
    expect(repo.get(id)?.deleteRequestedAt).toBeNull();
    repo.savePending({ ...meal("2026-01-15T12:30:00Z"), replacesId: id });
    repo.delete(id);
    expect(repo.get(id)).toBeNull();
    expect(repo.listPending()).toEqual([]);
  });
});

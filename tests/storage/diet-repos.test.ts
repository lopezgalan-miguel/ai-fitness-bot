import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";
import { PlansRepo } from "../../src/storage/repos/plans-repo.ts";
import { PricesRepo } from "../../src/storage/repos/prices-repo.ts";

const USER_ID = 111111111;
const OTHER = 333333333;
const per100g = { kcal: 165, proteinG: 31, carbsG: 0, fatG: 3.6 };

describe("FoodsRepo", () => {
  it("loads the seed and finds foods by name or alias, ignoring accents", () => {
    const repo = new FoodsRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([{ name: "Pechuga de pollo", aliases: ["pollo"], per100g, exchangeGroup: "carnes", shopSection: "Carnicería" }]);
    const [found] = repo.findOwn("POLLO");
    expect(found).toMatchObject({ source: "own", name: "Pechuga de pollo", per100g, exchangeGroup: "carnes", origin: "seed" });
    expect(repo.getByRef(found!.ref)).toEqual(found);
  });

  it("keeps the user's correction when the seed is loaded again", () => {
    const repo = new FoodsRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([{ name: "Pechuga de pollo", aliases: [], per100g }]);
    repo.saveOwn({ name: "pechuga de pollo", per100g: { ...per100g, kcal: 120 }, origin: "user" });
    repo.upsertSeed([{ name: "Pechuga de pollo", aliases: [], per100g }]);
    expect(repo.findOwn("pechuga de pollo")[0]).toMatchObject({ origin: "user", per100g: { kcal: 120 } });
  });

  it("caches searches and external foods per source", () => {
    const repo = new FoodsRepo(openDatabase(":memory:"), USER_ID);
    expect(repo.getCachedSearch("usda", "chicken breast")).toBeNull();
    repo.saveUsda([{ fdcId: 171477, name: "Chicken, broiler, breast, raw", per100g }]);
    repo.saveSearch("usda", "Chicken  Breast", ["usda:171477"]);
    expect(repo.getCachedSearch("usda", "chicken breast")).toEqual(["usda:171477"]);
    expect(repo.getByRef("usda:171477")).toMatchObject({ source: "usda", name: "Chicken, broiler, breast, raw" });
    repo.saveOff({ barcode: "3017624010701", name: "Crema de cacao", quantityG: 400, per100g });
    expect(repo.getByRef("off:3017624010701")).toMatchObject({ source: "off", quantityG: 400 });
  });

  it("keeps the weight of one piece: from the seed, from the user and from USDA once checked", () => {
    const repo = new FoodsRepo(openDatabase(":memory:"), USER_ID);
    repo.upsertSeed([{ name: "Huevo", aliases: [], per100g, unitWeightG: 55 }]);
    expect(repo.findOwn("huevo")[0]?.unitWeightG).toBe(55);
    repo.saveOwn({ name: "Plátano", per100g, origin: "user", unitWeightG: 120 });
    expect(repo.findOwn("plátano")[0]?.unitWeightG).toBe(120);
    repo.saveOwn({ name: "Arroz", per100g, origin: "user" });
    expect(repo.findOwn("arroz")[0]?.unitWeightG).toBeNull();

    repo.saveUsda([{ fdcId: 171287, name: "Egg, whole, raw, fresh", per100g }, { fdcId: 169756, name: "Rice, white", per100g }]);
    expect(repo.usdaWithoutUnitCheck()).toEqual([169756, 171287]);
    expect(repo.usdaWithoutUnitCheck([169756])).toEqual([169756]);
    repo.saveUsdaUnitWeight(171287, 44);
    repo.saveUsdaUnitWeight(169756, null);
    expect(repo.usdaWithoutUnitCheck()).toEqual([]);
    expect(repo.getByRef("usda:171287")?.unitWeightG).toBe(44);
    expect(repo.getByRef("usda:169756")?.unitWeightG).toBeNull();
  });

  it("keeps the source of a seed food to cite it, without showing it as its name", () => {
    const repo = new FoodsRepo(openDatabase(":memory:"), USER_ID);
    const source = { usdaFdcId: 169760, name: "Rice, white, medium-grain, raw, unenriched" };
    repo.upsertSeed([{ name: "Arroz blanco", aliases: [], per100g, source }, { name: "Sal", aliases: [], per100g }]);
    expect(repo.findOwn("arroz blanco")[0]).toMatchObject({ name: "Arroz blanco", sourceName: source.name });
    expect(repo.findOwn("sal")[0]?.sourceName).toBeNull();
    // The user's correction is no longer USDA's value: it stops citing it.
    repo.saveOwn({ name: "arroz blanco", per100g: { ...per100g, kcal: 340 }, origin: "user" });
    expect(repo.findOwn("arroz blanco")[0]).toMatchObject({ origin: "user", sourceName: null });
  });

  it("keeps users apart", () => {
    const db = openDatabase(":memory:");
    new FoodsRepo(db, USER_ID).upsertSeed([{ name: "Arroz", aliases: [], per100g }]);
    new FoodsRepo(db, USER_ID).saveSearch("usda", "rice", []);
    expect(new FoodsRepo(db, OTHER).findOwn("arroz")).toEqual([]);
    expect(new FoodsRepo(db, OTHER).getCachedSearch("usda", "rice")).toBeNull();
  });
});

describe("PlansRepo", () => {
  const content = { any: "plan" };

  it("versions drafts and keeps a single active plan per type, never overwriting", () => {
    const repo = new PlansRepo(openDatabase(":memory:"), USER_ID);
    const v1 = repo.saveDraft("diet", content, "Primera dieta", new Date("2026-01-01T10:00:00Z"));
    const v2 = repo.saveDraft("diet", { ...content, v: 2 }, "Menos arroz", new Date("2026-01-02T10:00:00Z"));
    expect([v1.version, v2.version]).toEqual([1, 2]);

    repo.activate(v1.id, new Date("2026-01-01T11:00:00Z"));
    repo.activate(v2.id, new Date("2026-01-02T11:00:00Z"));
    expect(repo.get(v1.id)).toMatchObject({ status: "archived", content });
    expect(repo.getActive("diet")).toMatchObject({ id: v2.id, version: 2, status: "active", reason: "Menos arroz" });
    expect(repo.getActive("training")).toBeNull();
  });

  it("activating a plan retires every other draft of its type, so none can come back", () => {
    const repo = new PlansRepo(openDatabase(":memory:"), USER_ID);
    const v1 = repo.saveDraft("diet", content, "x", new Date("2026-01-01T10:00:00Z"));
    const v2 = repo.saveDraft("diet", content, "y", new Date("2026-01-01T10:01:00Z"));
    repo.activate(v2.id);
    expect(repo.get(v1.id)?.status).toBe("archived");
    expect(repo.getLatestDraft("diet")).toBeNull();
  });

  it("archives one draft by id", () => {
    const repo = new PlansRepo(openDatabase(":memory:"), USER_ID);
    const v1 = repo.saveDraft("diet", content, "x");
    repo.archiveDraft(v1.id);
    expect(repo.get(v1.id)?.status).toBe("archived");
  });

  it("retires a plan whatever its status, the active one included, and lists the pending drafts", () => {
    const repo = new PlansRepo(openDatabase(":memory:"), USER_ID);
    const active = repo.saveDraft("diet", content, "Activa");
    repo.activate(active.id);
    const draft = repo.saveDraft("diet", content, "Borrador");
    expect(repo.listDrafts("diet").map((p) => p.id)).toEqual([draft.id]);
    repo.retire(active.id);
    repo.retire(draft.id);
    expect(repo.getActive("diet")).toBeNull();
    expect(repo.listDrafts("diet")).toEqual([]);
    expect(repo.get(active.id)?.status).toBe("archived");
  });

  it("archives the drafts made since a moment, for a turn that failed", () => {
    const repo = new PlansRepo(openDatabase(":memory:"), USER_ID);
    const before = repo.saveDraft("diet", content, "x", new Date("2026-01-01T10:00:00Z"));
    const during = repo.saveDraft("diet", content, "y", new Date("2026-01-02T10:00:01Z"));
    repo.discardDraftsSince(new Date("2026-01-02T10:00:00Z"));
    expect(repo.get(before.id)?.status).toBe("draft");
    expect(repo.get(during.id)?.status).toBe("archived");
  });

  it("does not show one user's plans to another", () => {
    const db = openDatabase(":memory:");
    const { id } = new PlansRepo(db, USER_ID).saveDraft("diet", content, "x");
    expect(new PlansRepo(db, OTHER).get(id)).toBeNull();
  });
});

describe("PricesRepo", () => {
  it("returns fresh prices, including a remembered miss, and forgets stale ones", () => {
    const repo = new PricesRepo(openDatabase(":memory:"), USER_ID);
    repo.save("category:en:bananas", 1.8, 12, new Date("2026-01-01T00:00:00Z"));
    repo.save("product:123", null, 0, new Date("2026-01-01T00:00:00Z"));
    const soon = new Date("2026-01-10T00:00:00Z");
    expect(repo.get("category:en:bananas", 30, soon)).toEqual({ pricePerKg: 1.8, samples: 12 });
    expect(repo.get("product:123", 30, soon)).toEqual({ pricePerKg: null, samples: 0 });
    expect(repo.get("category:en:bananas", 30, new Date("2026-03-01T00:00:00Z"))).toBeUndefined();
  });
});

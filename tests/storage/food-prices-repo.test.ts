import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { FoodPricesRepo } from "../../src/storage/repos/food-prices-repo.ts";
import { FoodsRepo } from "../../src/storage/repos/foods-repo.ts";

const USER = 111111111;
const URL_A = "https://ejemplo.es/avena";
const oats = { name: "Avena", per100g: { kcal: 370, proteinG: 13, carbsG: 59, fatG: 7 } };

describe("prices saved by chat", () => {
  it("keeps a web price with its address until the user corrects it, and never the other way round", () => {
    const repo = new FoodPricesRepo(openDatabase(":memory:"), USER);
    expect(repo.get("own:1")).toBeNull();
    expect(repo.saveWeb("own:1", 3.9, URL_A)).toBe(true);
    expect(repo.get("own:1")).toEqual({ pricePerKg: 3.9, origin: "web", sourceUrl: URL_A });
    repo.saveUser("own:1", 2.5);
    expect(repo.get("own:1")).toEqual({ pricePerKg: 2.5, origin: "user", sourceUrl: null });
    expect(repo.saveWeb("own:1", 9, URL_A)).toBe(false);
    expect(repo.get("own:1")?.pricePerKg).toBe(2.5);
  });

  it("refreshes a web price with a newer one", () => {
    const repo = new FoodPricesRepo(openDatabase(":memory:"), USER);
    repo.saveWeb("usda:5", 3, URL_A);
    expect(repo.saveWeb("usda:5", 4, "https://ejemplo.es/otra")).toBe(true);
    expect(repo.get("usda:5")).toMatchObject({ pricePerKg: 4, sourceUrl: "https://ejemplo.es/otra" });
  });

  it("keeps each user's prices apart", () => {
    const db = openDatabase(":memory:");
    new FoodPricesRepo(db, USER).saveUser("own:1", 2);
    expect(new FoodPricesRepo(db, 333333333).get("own:1")).toBeNull();
  });
});

describe("web address of an own food", () => {
  it("is kept with the estimate and removed when the user corrects the values", () => {
    const foods = new FoodsRepo(openDatabase(":memory:"), USER);
    const saved = foods.saveOwn({ ...oats, origin: "estimated", sourceUrl: URL_A });
    expect([saved.origin, saved.sourceUrl]).toEqual(["estimated", URL_A]);
    const corrected = foods.saveOwn({ ...oats, origin: "user" });
    expect([corrected.origin, corrected.sourceUrl]).toEqual(["user", null]);
  });
});

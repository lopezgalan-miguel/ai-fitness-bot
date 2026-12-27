import { describe, expect, it } from "vitest";
import type { WebResult } from "../../../web/search.ts";
import { createWebSession } from "../../shared/web-search.ts";
import { addFood, buildShoppingListTool, findAlternativesTool, savePlan, savePrice } from "../tools/index.ts";
import { logMeal } from "../tools/meals.ts";
import { dietFixture, mixRef, TODAY, weekOf } from "./fixtures.ts";

const OATS: WebResult = {
  title: "Copos de avena 500 g",
  snippet: "1,95 €. Por 100 g: 370 kcal, proteínas 13 g, hidratos 59 g, grasas 7 g",
  url: "https://ejemplo.es/avena",
};
const nutrition = { sourceUrl: OATS.url, grams: 100, kcal: 370, proteinG: 13, carbsG: 59, fatG: 7 };
const oatsFromWeb = { name: "Avena", origin: "estimated", web: nutrition };
const userValues = { kcal: 365, proteinG: 12, carbsG: 60, fatG: 6.5 };

/** What the user said, as the manager passes it on: it backs the user's own figures in these tests. */
const REQUEST = "Avena: 365 kcal, 12 g de proteína, 60 de hidratos y 6,5 de grasa. Me cuesta 2 €; otra, 5 €/kg";

async function webFixture(results: WebResult[] = [OATS]) {
  const fixture = dietFixture();
  const web = createWebSession({ source: { search: async () => ({ ok: true, results }) }, maxSearches: 3, agent: "dietitian", request: REQUEST, logger: fixture.deps.logger });
  await web.search({ query: "avena" });
  const deps = { ...fixture.deps, web };
  return { ...fixture, deps, web };
}

describe("nutrition values from the web", () => {
  it("are saved as an estimate per 100 g with their address", async () => {
    const { deps, web } = await webFixture();
    expect(addFood(deps, oatsFromWeb)).toMatchObject({
      ok: true,
      food: { origin: "estimated", sourceUrl: OATS.url, per100g: { kcal: 370, proteinG: 13, carbsG: 59, fatG: 7 } },
    });
    expect(web.sources()).toEqual({ kind: "saved", urls: [OATS.url] });
  });

  it("are rejected with an address that was not found, or a figure that is not in its text", async () => {
    const { deps, web } = await webFixture();
    expect(addFood(deps, { ...oatsFromWeb, web: { ...nutrition, sourceUrl: "https://ejemplo.es/inventada" } })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/search_web/),
    });
    expect(addFood(deps, { ...oatsFromWeb, web: { ...nutrition, fatG: 8 } })).toMatchObject({ ok: false, error: expect.stringMatching(/grasas/) });
    expect(deps.foods.findOwn("Avena")).toEqual([]);
    expect(web.sources()?.kind).toBe("consulted");
  });

  it("are rejected without web search, as the user's data, or together with other values", async () => {
    const { deps } = await webFixture();
    expect(addFood({ ...deps, web: null }, oatsFromWeb)).toMatchObject({ ok: false });
    expect(addFood(deps, { ...oatsFromWeb, origin: "user" })).toMatchObject({ ok: false });
    expect(addFood(deps, { ...oatsFromWeb, per100g: userValues })).toMatchObject({ ok: false });
    expect(addFood(deps, { name: "Avena", origin: "estimated" })).toMatchObject({ ok: false });
  });

  it("replace the model's estimate, and not the other way round", async () => {
    const { deps } = await webFixture();
    const guess = { name: "Avena", origin: "estimated", per100g: userValues };
    expect(addFood(deps, guess)).toMatchObject({ ok: true });
    expect(addFood(deps, oatsFromWeb)).toMatchObject({ ok: true });
    expect(addFood(deps, guess)).toMatchObject({ ok: false });
    expect(deps.foods.findOwn("Avena")[0]?.sourceUrl).toBe(OATS.url);
  });

  it("give way to the user's correction, for good", async () => {
    const { deps } = await webFixture();
    addFood(deps, oatsFromWeb);
    expect(addFood(deps, { name: "Avena", origin: "user", per100g: userValues })).toMatchObject({
      ok: true,
      food: { origin: "user", sourceUrl: null, per100g: userValues },
    });
    expect(addFood(deps, oatsFromWeb)).toMatchObject({ ok: false });
    expect(addFood(deps, { ...oatsFromWeb, name: "Mezcla de prueba" })).toMatchObject({ ok: false });
  });

  it("keep their address in a meal counted with them", async () => {
    const { deps } = await webFixture();
    const saved = addFood(deps, oatsFromWeb);
    const ref = saved.ok ? saved.food.ref : "";
    logMeal(deps, { mealType: "breakfast", description: "Avena", items: [{ food: ref, grams: 50 }, { food: mixRef, grams: 10 }], origin: "text" });
    const items = deps.meals.listPending()[0]?.items ?? [];
    expect(items.map((item) => [item.estimated, item.sourceUrl])).toEqual([[true, OATS.url], [false, undefined]]);
  });
});

describe("prices by chat", () => {
  const price = { food: mixRef, priceEur: 1.95, amount: 500, unit: "g" };

  it("saves a web price per kilo with its address, checked against its text", async () => {
    const { deps, web } = await webFixture();
    expect(savePrice(deps, { ...price, sourceUrl: OATS.url })).toMatchObject({ ok: true, pricePerKg: 3.9, origin: "web", sourceUrl: OATS.url });
    expect(web.sources()?.kind).toBe("saved");
    expect(savePrice(deps, { ...price, priceEur: 1.5, sourceUrl: OATS.url })).toMatchObject({ ok: false, error: expect.stringMatching(/precio/) });
    expect(savePrice(deps, { ...price, sourceUrl: "https://ejemplo.es/otra" })).toMatchObject({ ok: false });
    expect(deps.foodPrices.get(mixRef)?.pricePerKg).toBe(3.9);
  });

  it("saves the user's price without the web, and a later web price does not replace it", async () => {
    const { deps } = await webFixture();
    expect(savePrice({ ...deps, web: null }, { ...price, priceEur: 2 })).toMatchObject({ ok: true, pricePerKg: 4, origin: "user" });
    expect(savePrice(deps, { ...price, sourceUrl: OATS.url })).toMatchObject({ ok: false, error: expect.stringMatching(/usuario/) });
    expect(deps.foodPrices.get(mixRef)).toMatchObject({ pricePerKg: 4, origin: "user" });
  });

  it("takes the user's last price, whichever tool saved it", async () => {
    const { deps } = await webFixture();
    savePrice(deps, { ...price, priceEur: 2 });
    addFood(deps, { name: "Mezcla de prueba", origin: "user", per100g: userValues, pricePerKg: 5 });
    expect((await deps.prices.priceOf(deps.foods.getByRef(mixRef)!))?.pricePerKg).toBe(5);
  });

  it("does not save as the user's a figure the user did not give, after a search", async () => {
    const { deps } = await webFixture();
    expect(savePrice(deps, { ...price, priceEur: 9.99, sourceUrl: OATS.url })).toMatchObject({ ok: false });
    expect(savePrice(deps, { ...price, priceEur: 9.99 })).toMatchObject({ ok: false, error: expect.stringMatching(/usuario/) });
    expect(addFood(deps, { name: "Avena", origin: "user", per100g: { ...userValues, kcal: 380 } })).toMatchObject({ ok: false, error: expect.stringMatching(/kcal/) });
    expect(addFood(deps, { name: "Avena", origin: "user", per100g: userValues, pricePerKg: 9.99 })).toMatchObject({ ok: false });
    expect(deps.foodPrices.get(mixRef)).toBeNull();
    expect(savePrice(deps, { ...price, sourceUrl: OATS.url })).toMatchObject({ ok: true });
  });

  it("only takes a price in add_food from the user", async () => {
    const { deps } = await webFixture();
    expect(addFood(deps, { ...oatsFromWeb, pricePerKg: 3 })).toMatchObject({ ok: false, error: expect.stringMatching(/save_price/) });
  });

  it("prices a cooked food as the raw food it is bought as", async () => {
    const { deps } = await webFixture();
    deps.foods.upsertSeed([
      { name: "Arroz", aliases: [], per100g: { kcal: 360, proteinG: 7, carbsG: 79, fatG: 1 } },
      { name: "Arroz cocido", aliases: [], per100g: { kcal: 130, proteinG: 2.5, carbsG: 28, fatG: 0.3 }, cookedFrom: { food: "Arroz", yield: 2.8 } },
    ]);
    const raw = deps.foods.findOwn("Arroz")[0]!;
    const cooked = deps.foods.findOwn("Arroz cocido")[0]!;
    expect(savePrice(deps, { ...price, priceEur: 2, food: cooked.ref })).toMatchObject({ ok: true, food: raw.ref, name: "Arroz" });
    addFood(deps, { name: "Arroz cocido", origin: "user", per100g: userValues, pricePerKg: 5 });
    expect(deps.foodPrices.get(raw.ref)?.pricePerKg).toBe(5);
    expect(deps.foodPrices.get(cooked.ref)).toBeNull();
  });

  it("rejects an unknown food", async () => {
    const { deps } = await webFixture();
    expect(savePrice(deps, { ...price, food: "own:999" })).toMatchObject({ ok: false });
  });
});

describe("web prices in the cost of a diet", () => {
  it("are named with their address, and only those", async () => {
    const { deps } = await webFixture();
    const pork = deps.foods.findOwn("Mezcla de cerdo")[0]!;
    savePrice(deps, { food: pork.ref, priceEur: 1.95, amount: 500, unit: "g", sourceUrl: OATS.url });
    const plan = weekOf(1000);
    plan.days[0]!.meals[0]!.items.push({ food: pork.ref, grams: 100 });
    const draft = deps.plans.saveDraft("diet", { plan }, "Prueba", TODAY);
    expect(await buildShoppingListTool(deps, { planId: draft.id })).toMatchObject({
      ok: true,
      webPrices: [{ name: "Mezcla de cerdo", url: OATS.url }],
    });
    const saved = await savePlan(deps, { plan: weekOf(1000), reason: "Prueba" }, () => {});
    expect(saved).toMatchObject({ ok: true, webPrices: [] });
  });

  it("carry their address among the alternatives", async () => {
    const { deps } = await webFixture();
    deps.profiles.save({ ...deps.profiles.get()!, foodExclusions: [] });
    const pork = deps.foods.findOwn("Mezcla de cerdo")[0]!;
    savePrice(deps, { food: pork.ref, priceEur: 1.95, amount: 500, unit: "g", sourceUrl: OATS.url });
    const found = await findAlternativesTool(deps, { food: mixRef, grams: 100 });
    expect(found.ok && found.alternatives.find((a) => a.ref === pork.ref)).toMatchObject({ pricePerKg: 3.9, priceSourceUrl: OATS.url });
  });
});

import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { scriptedModel, systemPromptOf, textResult } from "../../../../tests/helpers/mock-model.ts";
import { createLogger } from "../../../logger.ts";
import { createTranslator } from "../agent.ts";

const CHICKEN = "Chicken, broiler or fryers, breast, skinless, boneless, meat only, raw";
const RICE = "Rice, white, long-grain, regular, raw, unenriched";
const LENTILS = "Lentils, mature seeds, cooked, boiled, without salt";
const MILK = "Milk, reduced fat, fluid, 2% milkfat, with added vitamin A and vitamin D";

const json = (value: unknown) => textResult(JSON.stringify(value), { input: 200, output: 30 });

function logged() {
  const lines: string[] = [];
  return { logger: createLogger("info", (line) => lines.push(line)), entries: () => lines.map((l) => JSON.parse(l)) };
}

describe("food name translator", () => {
  it("translates a batch in a single call, with structured output validated by schema", async () => {
    const { logger, entries } = logged();
    const model = scriptedModel([
      json({ names: [{ id: 2, name: " Arroz blanco crudo " }, { id: 1, name: "Pechuga de pollo cruda" }] }),
    ]);
    const names = await createTranslator({ model, logger }).translate([CHICKEN, RICE]);
    expect(names).toEqual(["Pechuga de pollo cruda", "Arroz blanco crudo"]);
    expect(model.doGenerateCalls).toHaveLength(1);
    // Structured output: the model was asked for JSON with the translator's schema, and has no tools.
    expect(model.doGenerateCalls[0]?.responseFormat).toMatchObject({ type: "json" });
    expect(JSON.stringify(model.doGenerateCalls[0]?.responseFormat)).toContain("names");
    expect(model.doGenerateCalls[0]?.tools ?? []).toEqual([]);
    // Every name goes in the request, numbered.
    const request = JSON.stringify(model.doGenerateCalls[0]?.prompt.filter((m) => m.role === "user"));
    expect(request).toContain(`1. ${CHICKEN}`);
    expect(request).toContain(`2. ${RICE}`);
    expect(systemPromptOf(model, 0)).toMatch(/español de España/);
    expect(entries()).toContainEqual(
      expect.objectContaining({ msg: "translator_completed", names: 2, translated: 2, inputTokens: 200, outputTokens: 30 }),
    );
  });

  it("gives null for a name the model leaves out, repeats, or answers with figures that are not in the original", async () => {
    const model = scriptedModel([
      json({
        names: [
          { id: 1, name: "Pechuga de pollo cruda" },
          { id: 2, name: "Arroz" },
          { id: 2, name: "Arroz blanco crudo" },
          { id: 3, name: "Leche semidesnatada 1,5 %" },
          { id: 9, name: "Inventado" },
        ],
      }),
    ]);
    const names = await createTranslator({ model, logger: logged().logger }).translate([CHICKEN, RICE, MILK, LENTILS]);
    // 1 is fine; 2 is repeated, 3 invents a figure and 4 is missing.
    expect(names).toEqual(["Pechuga de pollo cruda", null, null, null]);
  });

  it("keeps the figures of the original name", async () => {
    const model = scriptedModel([json({ names: [{ id: 1, name: "Leche semidesnatada (2 % de grasa)" }] })]);
    expect(await createTranslator({ model, logger: logged().logger }).translate([MILK])).toEqual(["Leche semidesnatada (2 % de grasa)"]);
  });

  it("does not call the model for an empty batch", async () => {
    const model = scriptedModel([]);
    expect(await createTranslator({ model, logger: logged().logger }).translate([])).toEqual([]);
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("fails when the answer does not match the schema: the code never takes an unvalidated name", async () => {
    const model = scriptedModel([textResult("Pechuga de pollo cruda")]);
    await expect(createTranslator({ model, logger: logged().logger }).translate([CHICKEN])).rejects.toThrow();
  });

  it("fails when the model fails", async () => {
    const model = scriptedModel([]);
    model.doGenerate = async () => {
      throw new Error("overloaded");
    };
    await expect(createTranslator({ model, logger: logged().logger }).translate([CHICKEN])).rejects.toThrow();
  });
});

describe("the translator's prompt", () => {
  const prompt = readFileSync(new URL("../prompt.md", import.meta.url), "utf8");

  it("asks for a short name in the Spanish of Spain, as said when shopping or on a menu", () => {
    expect(prompt).toMatch(/español de España/);
    expect(prompt).toMatch(/compra/);
    expect(prompt).toMatch(/menú/);
    expect(prompt).toMatch(/Pechuga de pollo cruda/);
  });

  it("keeps raw or cooked and the relevant state, and only translates", () => {
    expect(prompt).toMatch(/crudo/);
    expect(prompt).toMatch(/cocido/);
    expect(prompt).toMatch(/desnatado/);
    expect(prompt).toMatch(/conserva/);
    expect(prompt).toMatch(/[Ss]olo traduces/);
    expect(prompt).toMatch(/cifras/);
  });
});

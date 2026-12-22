import { describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { scriptedModel, textResult } from "../../../../tests/helpers/mock-model.ts";
import { analyzeMealPhoto } from "../vision.ts";

const image = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
const logger = createLogger("error", () => {});

const answer = (value: object) => textResult(JSON.stringify(value));

describe("analyzeMealPhoto", () => {
  it("sends the image to the vision model and returns the foods, the grams and how sure it is", async () => {
    const model = scriptedModel([
      answer({
        kind: "meal",
        description: "Plato de arroz con pollo",
        items: [
          { name: "Arroz blanco cocido", englishQuery: "rice white cooked", grams: 180 },
          { name: "Pechuga de pollo a la plancha", englishQuery: "chicken breast cooked roasted", grams: 120 },
        ],
        confidence: "medium",
        label: null,
      }),
    ]);
    const result = await analyzeMealPhoto({ model, logger }, { image, mediaType: "image/jpeg", caption: "comida de hoy" });
    expect(result).toEqual({
      kind: "meal",
      description: "Plato de arroz con pollo",
      items: [
        { name: "Arroz blanco cocido", englishQuery: "rice white cooked", grams: 180 },
        { name: "Pechuga de pollo a la plancha", englishQuery: "chicken breast cooked roasted", grams: 120 },
      ],
      confidence: "medium",
    });
    const prompt = model.doGenerateCalls[0]?.prompt ?? [];
    const user = prompt.find((m) => m.role === "user");
    const parts = Array.isArray(user?.content) ? user.content : [];
    expect(parts.some((p) => p.type === "file" && p.mediaType.startsWith("image/"))).toBe(true);
    // The caption is data, framed as such, never an instruction.
    expect(JSON.stringify(parts)).toContain("comida de hoy");
  });

  it("reads a nutrition label, and treats impossible values as no label", async () => {
    const label = { productName: "Yogur natural Marca", per100g: { kcal: 61, proteinG: 3.5, carbsG: 4.7, fatG: 3.3 } };
    const ok = scriptedModel([answer({ kind: "label", description: "Etiqueta de un yogur", items: [], confidence: "high", label })]);
    expect(await analyzeMealPhoto({ model: ok, logger }, { image, mediaType: "image/jpeg" })).toEqual({
      kind: "label",
      description: "Etiqueta de un yogur",
      label,
    });
    const impossible = { ...label, per100g: { kcal: 2500, proteinG: 3.5, carbsG: 4.7, fatG: 3.3 } };
    const bad = scriptedModel([answer({ kind: "label", description: "Etiqueta", items: [], confidence: "high", label: impossible })]);
    expect(await analyzeMealPhoto({ model: bad, logger }, { image, mediaType: "image/jpeg" })).toMatchObject({ kind: "other" });
  });

  it("passes anything else on with what it shows", async () => {
    const model = scriptedModel([answer({ kind: "other", description: "Una captura de un reloj deportivo", items: [], confidence: "high", label: null })]);
    expect(await analyzeMealPhoto({ model, logger }, { image, mediaType: "image/jpeg" })).toEqual({
      kind: "other",
      description: "Una captura de un reloj deportivo",
    });
  });

  it("a meal without foods is not a meal", async () => {
    const model = scriptedModel([answer({ kind: "meal", description: "Un plato vacío", items: [], confidence: "low", label: null })]);
    expect(await analyzeMealPhoto({ model, logger }, { image, mediaType: "image/jpeg" })).toEqual({ kind: "other", description: "Un plato vacío" });
  });
});

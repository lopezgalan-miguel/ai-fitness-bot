import { readFileSync } from "node:fs";
import { generateText, Output, type LanguageModel } from "ai";
import { z } from "zod";
import type { Logger } from "../../logger.ts";

/**
 * A small, cheap agent (meant for Haiku) that gives USDA's English food descriptions a short Spanish
 * name. It is not a specialist of the manager: the food lookup calls it from code. It only translates.
 */
const PROMPT = readFileSync(new URL("./prompt.md", import.meta.url), "utf8");

export const foodNamesSchema = z.object({
  names: z
    .array(
      z.object({
        id: z.number().int().describe("Número del alimento en la lista"),
        name: z.string().trim().min(1).max(80).describe("Nombre corto en español de España"),
      }),
    )
    .describe("Un nombre por cada alimento de la lista"),
});

export type FoodNameTranslator = {
  /**
   * Spanish names for `englishNames`, in the same order, in a single model call. A name the model
   * leaves out, repeats or answers with figures the original lacks comes back as null. Throws if
   * the model fails or its answer does not match the schema.
   */
  translate(englishNames: string[]): Promise<(string | null)[]>;
};

const figuresOf = (text: string): string[] => text.match(/\d+/g) ?? [];

/** Only translates: a Spanish name with a figure that the English one lacks is not taken. */
const keepsFigures = (english: string, spanish: string) => figuresOf(spanish).every((figure) => figuresOf(english).includes(figure));

export function createTranslator(deps: { model: LanguageModel; logger: Logger }): FoodNameTranslator {
  return {
    async translate(englishNames) {
      if (englishNames.length === 0) return [];
      const result = await generateText({
        model: deps.model,
        instructions: PROMPT,
        output: Output.object({
          schema: foodNamesSchema,
          name: "nombres_alimentos",
          description: "Nombre en español de cada alimento de la lista, por su número",
        }),
        prompt: `Traduce estos alimentos:\n${englishNames.map((name, i) => `${i + 1}. ${name}`).join("\n")}`,
      });
      const byId = new Map<number, string | null>();
      for (const { id, name } of result.output.names) byId.set(id, byId.has(id) ? null : name);
      const names = englishNames.map((english, i) => {
        const spanish = byId.get(i + 1) ?? null;
        return spanish !== null && keepsFigures(english, spanish) ? spanish : null;
      });
      deps.logger.info("translator_completed", {
        names: englishNames.length,
        translated: names.filter((name) => name !== null).length,
        inputTokens: result.usage.inputTokens,
        outputTokens: result.usage.outputTokens,
      });
      return names;
    },
  };
}

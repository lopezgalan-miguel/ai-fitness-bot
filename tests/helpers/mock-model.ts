import { MockLanguageModelV4 } from "ai/test";

// Derived from the mock so the tests need no direct dependency on @ai-sdk/provider.
type LanguageModelV4GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

const usage = (input: number, output: number) => ({
  inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

export function textResult(text: string, tokens = { input: 100, output: 20 }): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: undefined },
    usage: usage(tokens.input, tokens.output),
    warnings: [],
  };
}

let nextCall = 1;

export function toolCallResult(toolName: string, input: unknown): LanguageModelV4GenerateResult {
  return {
    content: [
      { type: "tool-call", toolCallId: `call-${nextCall++}`, toolName, input: JSON.stringify(input) },
    ],
    finishReason: { unified: "tool-calls", raw: undefined },
    usage: usage(100, 10),
    warnings: [],
  };
}

/** A model that answers each call with the next result in order. */
export function scriptedModel(results: LanguageModelV4GenerateResult[]): MockLanguageModelV4 {
  return new MockLanguageModelV4({ provider: "mock", modelId: "mock-model", doGenerate: results });
}

/** The system prompt the model received on a given call. */
export function systemPromptOf(model: MockLanguageModelV4, call: number): string {
  const prompt = model.doGenerateCalls[call]?.prompt ?? [];
  return prompt
    .filter((m) => m.role === "system")
    .map((m) => m.content)
    .join("\n");
}

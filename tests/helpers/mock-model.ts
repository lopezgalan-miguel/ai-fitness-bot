import { MockLanguageModelV4 } from "ai/test";

// Derived from the mock so the tests need no direct dependency on @ai-sdk/provider.
type LanguageModelV4GenerateResult = Awaited<ReturnType<MockLanguageModelV4["doGenerate"]>>;

type Tokens = { input: number; output: number; cacheRead?: number; cacheWrite?: number };

const usage = ({ input, output, cacheRead = 0, cacheWrite = 0 }: Tokens) => ({
  inputTokens: { total: input, noCache: input - cacheRead - cacheWrite, cacheRead, cacheWrite },
  outputTokens: { total: output, text: output, reasoning: 0 },
});

export function textResult(text: string, tokens: Tokens = { input: 100, output: 20 }): LanguageModelV4GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: undefined },
    usage: usage(tokens),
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
    usage: usage({ input: 100, output: 10 }),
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

/** The system messages the model received on a given call, as sent (with their provider options). */
export function systemMessagesOf(model: MockLanguageModelV4, call: number) {
  return (model.doGenerateCalls[call]?.prompt ?? []).filter((m) => m.role === "system");
}

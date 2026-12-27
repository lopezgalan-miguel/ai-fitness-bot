import { describe, expect, it } from "vitest";
import { resolveModel, resolveTranscriptionModel, systemMessages } from "../model.ts";

// Building a provider model makes no network request, so these run offline.
describe("resolveModel", () => {
  it.each([
    ["anthropic:claude-sonnet-5-5", "anthropic", "claude-sonnet-5-5"],
    ["openai:gpt-test", "openai", "gpt-test"],
    ["google:gemini-test", "google", "gemini-test"],
  ])("resolves %s without code changes", (id, provider, modelId) => {
    const model = resolveModel(id);
    expect(typeof model).toBe("object");
    if (typeof model === "string") throw new Error("unexpected string model");
    expect(model.provider.startsWith(provider)).toBe(true);
    expect(model.modelId).toBe(modelId);
  });

  it("throws for an unknown provider", () => {
    expect(() => resolveModel("mistral:large")).toThrow();
  });
});

describe("resolveTranscriptionModel", () => {
  it("resolves the providers that transcribe, and rejects the one that does not", () => {
    expect(resolveTranscriptionModel("google:gemini-transcribe-1").modelId).toBe("gemini-transcribe-1");
    expect(resolveTranscriptionModel("openai:gpt-test").provider).toMatch(/^openai/);
    expect(() => resolveTranscriptionModel("anthropic:claude-test")).toThrow(/no transcribe/);
  });
});

describe("systemMessages", () => {
  it("marks only the part that never changes for Anthropic's prompt cache", () => {
    expect(systemMessages({ stable: "FIJO", dynamic: "VARIABLE" })).toEqual([
      { role: "system", content: "FIJO", providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
      { role: "system", content: "VARIABLE" },
    ]);
  });
});

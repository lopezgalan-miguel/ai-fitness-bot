// The only module that knows which language-model providers exist.
import { anthropic } from "@ai-sdk/anthropic";
import { google } from "@ai-sdk/google";
import { openai } from "@ai-sdk/openai";
import { createProviderRegistry, type LanguageModel, type SystemModelMessage } from "ai";

export const PROVIDERS = ["anthropic", "openai", "google"] as const;
export type Provider = (typeof PROVIDERS)[number];

/** Environment variable each provider package reads its API key from. */
export const PROVIDER_KEY_ENV: Record<Provider, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
};

const MODEL_ID = /^([a-z]+):(\S+)$/;

/** Returns the provider of a `provider:model` id, or null if the id is malformed or unknown. */
export function providerOf(id: string): Provider | null {
  const match = MODEL_ID.exec(id);
  const provider = match?.[1];
  return PROVIDERS.find((p) => p === provider) ?? null;
}

const registry = createProviderRegistry({ anthropic, openai, google });

/**
 * Resolves `provider:model` (for example `anthropic:claude-sonnet-5-5`) to a model
 * instance. Never a bare string, which the AI SDK would route through its gateway.
 */
export function resolveModel(id: string): Exclude<LanguageModel, string> {
  const provider = providerOf(id);
  if (provider === null) throw new Error(`Modelo no válido: ${id}`);
  return registry.languageModel(id as `${Provider}:${string}`);
}

/** The providers with speech to text: Anthropic has none. */
export const transcribes = (id: string): boolean => ["openai", "google"].includes(providerOf(id) ?? "");

export function resolveTranscriptionModel(id: string) {
  if (!transcribes(id)) throw new Error(`Este proveedor no transcribe audio: ${id}`);
  return registry.transcriptionModel(id as `${Provider}:${string}`);
}
export type TranscriptionModel = ReturnType<typeof resolveTranscriptionModel>;

/** The user speaks Spanish: said outright, a short note is not taken for another language. Each provider reads its own. */
export const TRANSCRIPTION_OPTIONS = { google: { languageCodes: ["es-ES"] }, openai: { language: "es" } };

/**
 * System messages with the part that never changes marked for Anthropic's prompt cache: later calls
 * within five minutes read it at a fraction of the input price. Other providers ignore the mark.
 */
export function systemMessages({ stable, dynamic }: { stable: string; dynamic: string }): SystemModelMessage[] {
  return [
    { role: "system", content: stable, providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
    { role: "system", content: dynamic },
  ];
}

import { NoTranscriptGeneratedError, transcribe } from "ai";
import type { Logger } from "../../logger.ts";
import { TRANSCRIPTION_OPTIONS, type TranscriptionModel } from "../shared/model.ts";

/** The turns wait in a queue behind this call: it cannot hang. */
const TIMEOUT_MS = 60_000;

/** `transcribe` returns what the audio says, or null if nothing is heard in it. */
export type Transcriber = { transcribe(audio: Uint8Array): Promise<string | null> };

/** Speech to text for the voice notes. Called by code, without a prompt or tools; the audio is never stored. */
export function createTranscriber({ model, logger }: { model: TranscriptionModel; logger: Logger }): Transcriber {
  return {
    async transcribe(audio) {
      let text = "";
      try {
        const result = await transcribe({ model, audio, providerOptions: TRANSCRIPTION_OPTIONS, abortSignal: AbortSignal.timeout(TIMEOUT_MS) });
        text = result.text.trim();
      } catch (error) {
        if (!NoTranscriptGeneratedError.isInstance(error)) throw error;
      }
      logger.info("audio_transcribed", { bytes: audio.byteLength, characters: text.length });
      return text === "" ? null : text;
    },
  };
}

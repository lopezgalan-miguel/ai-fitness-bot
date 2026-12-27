import { APICallError } from "ai";
import { MockTranscriptionModelV4 } from "ai/test";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { UsageRepo } from "../../../storage/repos/usage-repo.ts";
import { createSpend, SpendLimitError } from "../../shared/spend.ts";
import { createTranscriber } from "../agent.ts";

const NOW = new Date("2026-01-15T12:00:00Z");
/** The first bytes of an OGG file, what Telegram sends for a voice note. */
const ogg = new Uint8Array([0x4f, 0x67, 0x67, 0x53, 0, 0, 0, 0]);
type Generate = MockTranscriptionModelV4["doGenerate"];

let usage: UsageRepo;
let lines: string[];
let calls: Parameters<Generate>[0][];
beforeEach(() => {
  usage = new UsageRepo(openDatabase(":memory:"), 111111111);
  lines = [];
  calls = [];
});

function setup(answer: () => string, dailyCallLimit = 10) {
  const logger = createLogger("debug", (line) => lines.push(line));
  const model = new MockTranscriptionModelV4({
    doGenerate: async (options) => {
      calls.push(options);
      return { text: answer(), segments: [], language: undefined, durationInSeconds: undefined, warnings: [], response: { timestamp: NOW, modelId: "m" } };
    },
  });
  const spend = createSpend({ usage, dailyCallLimit, maxTurnTokens: 1000, timezone: "Europe/Madrid", now: () => NOW, logger });
  return { transcriber: createTranscriber({ model: spend.meterTranscription("transcriber", model), logger }), spend };
}

describe("transcriber", () => {
  it("returns the text of a voice note, asking for Spanish and telling the model it is OGG", async () => {
    const { transcriber } = setup(() => "  press banca 4x8 con 80 \n");
    expect(await transcriber.transcribe(ogg)).toBe("press banca 4x8 con 80");
    expect(calls[0]).toMatchObject({ mediaType: "audio/ogg", providerOptions: { google: { languageCodes: ["es-ES"] }, openai: { language: "es" } } });
  });

  it("is null when nothing is heard, without charging a retry", async () => {
    for (const heard of ["", "   "]) expect(await setup(() => heard).transcriber.transcribe(ogg)).toBeNull();
    expect(calls).toHaveLength(2);
  });

  it("counts towards the daily limit and shows in /gasto", async () => {
    const { transcriber, spend } = setup(() => "hola", 1);
    await transcriber.transcribe(ogg);
    expect(spend.report()).toMatch(/- Audios: 1 llamada\.$/);
    await expect(transcriber.transcribe(ogg)).rejects.toThrow(SpendLimitError);
    expect(calls).toHaveLength(1);
  });

  it("counts a failed call", async () => {
    const { transcriber } = setup(() => {
      throw new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode: 400, isRetryable: false });
    });
    await expect(transcriber.transcribe(ogg)).rejects.toThrow();
    expect(usage.ofDay("2026-01-15")).toMatchObject([{ agent: "transcriber", calls: 1, failures: 1 }]);
  });

  it("never logs what the user said", async () => {
    await setup(() => "dato-privado").transcriber.transcribe(ogg);
    expect(lines.join("")).toContain("audio_transcribed");
    expect(lines.join("")).not.toContain("dato-privado");
  });
});

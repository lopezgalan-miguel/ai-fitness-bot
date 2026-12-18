import type { ModelMessage } from "ai";
import { beforeEach, describe, expect, it } from "vitest";
import { summarizeIfNeeded } from "../summarizer.ts";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { MessageRepo } from "../../../storage/repos/message-repo.ts";
import { scriptedModel, textResult } from "../../../../tests/helpers/mock-model.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

let messages: MessageRepo;
const logger = createLogger("error", () => {});

function addExchanges(count: number) {
  for (let i = 1; i <= count; i++) {
    messages.append([
      { role: "user", message: { role: "user", content: `pregunta ${i}` } },
      { role: "assistant", message: { role: "assistant", content: `respuesta ${i}` } },
    ]);
  }
}

const contents = () => messages.unsummarized().map((m) => (m.message as ModelMessage).content);

beforeEach(() => {
  messages = new MessageRepo(openDatabase(":memory:"), USER_ID);
});

describe("summarizeIfNeeded", () => {
  it("does nothing while the history fits", async () => {
    addExchanges(5);
    const model = scriptedModel([]);
    expect(await summarizeIfNeeded({ model, messages, historyMaxMessages: 10, logger })).toBe(false);
    expect(model.doGenerateCalls).toHaveLength(0);
  });

  it("summarizes the oldest messages, keeps the recent half and starts it on a user message", async () => {
    addExchanges(6); // 12 messages
    const model = scriptedModel([textResult("RESUMEN-NUEVO")]);
    expect(await summarizeIfNeeded({ model, messages, historyMaxMessages: 10, logger })).toBe(true);

    expect(messages.getSummary()?.text).toBe("RESUMEN-NUEVO");
    // Keeps the last 5 (half of 10), trimmed to start on a user message: 4 remain.
    expect(contents()).toEqual(["pregunta 5", "respuesta 5", "pregunta 6", "respuesta 6"]);
    const prompt = JSON.stringify(model.doGenerateCalls[0]?.prompt);
    expect(prompt).toContain("pregunta 1");
    expect(prompt).toContain("respuesta 4");
    expect(prompt).not.toContain("pregunta 5");
  });

  it("folds the previous summary into the new one", async () => {
    messages.saveSummary("RESUMEN-ANTERIOR", 0);
    addExchanges(6);
    const model = scriptedModel([textResult("RESUMEN-NUEVO")]);
    await summarizeIfNeeded({ model, messages, historyMaxMessages: 10, logger });
    expect(JSON.stringify(model.doGenerateCalls[0]?.prompt)).toContain("RESUMEN-ANTERIOR");
  });

  it("keeps everything when the model fails, so the turn can still go on", async () => {
    addExchanges(6);
    const model = scriptedModel([]);
    model.doGenerate = async () => {
      throw new Error("boom");
    };
    expect(await summarizeIfNeeded({ model, messages, historyMaxMessages: 10, logger })).toBe(false);
    expect(messages.getSummary()).toBeNull();
    expect(contents()).toHaveLength(12);
  });
});

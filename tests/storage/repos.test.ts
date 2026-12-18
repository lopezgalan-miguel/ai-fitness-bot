import type { ModelMessage } from "ai";
import { beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../src/storage/db.ts";
import { MessageRepo, startAtUserMessage } from "../../src/storage/repos/message-repo.ts";
import { ProfileRepo } from "../../src/storage/repos/profile-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";

/** Fictitious user id for the tests. */
const USER_ID = 111111111;

const user = (text: string): ModelMessage => ({ role: "user", content: text });
const assistant = (text: string): ModelMessage => ({ role: "assistant", content: text });
const toolCall: ModelMessage = {
  role: "assistant",
  content: [{ type: "tool-call", toolCallId: "c1", toolName: "get_profile", input: {} }],
};
const toolResult: ModelMessage = {
  role: "tool",
  content: [
    {
      type: "tool-result",
      toolCallId: "c1",
      toolName: "get_profile",
      output: { type: "json", value: { ok: true } },
    },
  ],
};

describe("ProfileRepo", () => {
  let repo: ProfileRepo;
  beforeEach(() => {
    repo = new ProfileRepo(openDatabase(":memory:"), USER_ID);
  });

  it("returns null before the first save", () => {
    expect(repo.get()).toBeNull();
  });

  it("keeps a single row that each save replaces", () => {
    repo.save({ goal: "a" });
    repo.save({ goal: "b", trainingDays: ["mon", "thu"] });
    expect(repo.get()).toEqual({ goal: "b", trainingDays: ["mon", "thu"] });
  });

  it("refuses to save an invalid profile", () => {
    expect(() => repo.save({ heightCm: -1 } as never)).toThrow();
    expect(repo.get()).toBeNull();
  });
});

describe("MessageRepo", () => {
  let repo: MessageRepo;
  beforeEach(() => {
    repo = new MessageRepo(openDatabase(":memory:"), USER_ID);
  });

  it("stores model messages with their role and returns them in order", () => {
    repo.append([
      { role: "user", message: user("hola") },
      { role: "assistant", message: toolCall },
      { role: "tool", message: toolResult },
      { role: "assistant", message: assistant("¿Cuál es tu objetivo?"), tokens: 42 },
    ]);
    const stored = repo.unsummarized();
    expect(stored.map((m) => m.role)).toEqual(["user", "assistant", "tool", "assistant"]);
    expect(stored[1]?.message).toEqual(toolCall);
    expect(stored[3]?.tokens).toBe(42);
    expect(stored[0]?.createdAt).toMatch(/Z$/);
  });

  it("excludes messages covered by the summary", () => {
    repo.append([{ role: "user", message: user("a") }, { role: "assistant", message: assistant("b") }]);
    const [first] = repo.unsummarized();
    repo.saveSummary("Resumen", first!.id);
    expect(repo.unsummarized().map((m) => m.message)).toEqual([assistant("b")]);
    expect(repo.getSummary()).toMatchObject({ text: "Resumen", coversUpToId: first!.id });
  });

  it("replaces the previous summary", () => {
    repo.saveSummary("uno", 1);
    repo.saveSummary("dos", 2);
    expect(repo.getSummary()?.text).toBe("dos");
  });
});

describe("startAtUserMessage", () => {
  it("drops leading assistant and tool messages so no tool result loses its call", () => {
    const messages = [toolResult, assistant("x"), user("hola"), toolCall, toolResult].map(
      (message, i) => ({ id: i + 1, role: message.role as "user" | "assistant" | "tool", message, createdAt: "", tokens: null }),
    );
    expect(startAtUserMessage(messages).map((m) => m.id)).toEqual([3, 4, 5]);
  });

  it("returns nothing when there is no user message", () => {
    expect(startAtUserMessage([{ id: 1, role: "tool", message: toolResult, createdAt: "", tokens: null }])).toEqual([]);
  });
});

describe("SettingsRepo", () => {
  it("returns null for an unknown key and overwrites values", () => {
    const repo = new SettingsRepo(openDatabase(":memory:"), USER_ID);
    expect(repo.get("x")).toBeNull();
    repo.set("x", "1");
    repo.set("x", "2");
    expect(repo.get("x")).toBe("2");
  });
});

import { describe, expect, it } from "vitest";
import { splitMessage, TELEGRAM_MAX_LENGTH } from "../../src/channels/split.ts";

describe("splitMessage", () => {
  it("leaves a short text alone", () => {
    expect(splitMessage("hola")).toEqual(["hola"]);
  });

  it("uses Telegram's 4096 character limit", () => {
    expect(TELEGRAM_MAX_LENGTH).toBe(4096);
  });

  it("cuts at paragraph breaks first", () => {
    const text = `${"a".repeat(6)}\n\n${"b".repeat(6)}`;
    expect(splitMessage(text, 10)).toEqual(["aaaaaa", "bbbbbb"]);
  });

  it("cuts at line breaks when a paragraph is too long", () => {
    const text = `${"a".repeat(6)}\n${"b".repeat(6)}`;
    expect(splitMessage(text, 10)).toEqual(["aaaaaa", "bbbbbb"]);
  });

  it("cuts hard when there is no break, and never exceeds the limit", () => {
    const chunks = splitMessage("x".repeat(25), 10);
    expect(chunks).toEqual(["x".repeat(10), "x".repeat(10), "x".repeat(5)]);
  });

  it("loses no visible text on a long mixed message", () => {
    const text = Array.from({ length: 300 }, (_, i) => `Línea ${i} ${"z".repeat(i % 40)}`).join("\n");
    const chunks = splitMessage(text);
    expect(chunks.every((c) => c.length <= 4096)).toBe(true);
    expect(chunks.join("\n").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
  });
});

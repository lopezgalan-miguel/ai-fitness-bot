import { describe, expect, it } from "vitest";
import { createLogger } from "../src/logger.ts";

const fixedNow = () => new Date("2026-01-15T10:30:00.000Z");

function capture(level: Parameters<typeof createLogger>[0]) {
  const lines: string[] = [];
  const logger = createLogger(level, (line) => lines.push(line), fixedNow);
  return { logger, lines };
}

describe("createLogger", () => {
  it("writes one JSON line with time, level, message and fields", () => {
    const { logger, lines } = capture("info");
    logger.info("started", { botUsername: "test_bot" });
    expect(lines).toHaveLength(1);
    expect(lines[0]?.endsWith("\n")).toBe(true);
    expect(JSON.parse(lines[0] ?? "")).toEqual({
      time: "2026-01-15T10:30:00.000Z",
      level: "info",
      msg: "started",
      botUsername: "test_bot",
    });
  });

  it("drops messages below the configured level", () => {
    const { logger, lines } = capture("warn");
    logger.debug("a");
    logger.info("b");
    logger.warn("c");
    logger.error("d");
    expect(lines.map((line) => JSON.parse(line).msg)).toEqual(["c", "d"]);
  });

  it("does not let fields overwrite time, level or msg", () => {
    const { logger, lines } = capture("debug");
    logger.debug("real", { msg: "fake", level: "error", time: "never" });
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      time: "2026-01-15T10:30:00.000Z",
      level: "debug",
      msg: "real",
    });
  });
});

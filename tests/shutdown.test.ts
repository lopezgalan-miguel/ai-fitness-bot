import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { installShutdown } from "../src/shutdown.ts";
import { createLogger } from "../src/logger.ts";

describe("installShutdown", () => {
  it.each(["SIGINT", "SIGTERM"])("stops on %s", (signal) => {
    const signals = new EventEmitter();
    const stop = vi.fn(async () => {});
    installShutdown(signals, stop, createLogger("error", () => {}));
    signals.emit(signal);
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("stops only once when signals repeat", () => {
    const signals = new EventEmitter();
    const stop = vi.fn(async () => {});
    installShutdown(signals, stop, createLogger("error", () => {}));
    signals.emit("SIGTERM");
    signals.emit("SIGTERM");
    signals.emit("SIGINT");
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("logs the signal received", () => {
    const signals = new EventEmitter();
    const lines: string[] = [];
    installShutdown(signals, async () => {}, createLogger("info", (l) => lines.push(l)));
    signals.emit("SIGTERM");
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ msg: "shutdown_requested", signal: "SIGTERM" });
  });
});

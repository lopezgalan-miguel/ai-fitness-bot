import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installShutdown, SHUTDOWN_GRACE_MS } from "../src/shutdown.ts";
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
    installShutdown(signals, stop, createLogger("error", () => {}), () => {});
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

describe("installShutdown when stop hangs", () => {
  afterEach(() => vi.useRealTimers());

  const hangingStop = () => new Promise<void>(() => {});

  it("forces exit with code 1 after the grace period", () => {
    vi.useFakeTimers();
    const signals = new EventEmitter();
    const exit = vi.fn();
    const lines: string[] = [];
    installShutdown(signals, hangingStop, createLogger("info", (l) => lines.push(l)), exit);
    signals.emit("SIGTERM");
    vi.advanceTimersByTime(SHUTDOWN_GRACE_MS - 1);
    expect(exit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(exit).toHaveBeenCalledWith(1);
    expect(lines.map((l) => JSON.parse(l).msg)).toContain("shutdown_timeout");
  });

  it("exits at once on a second signal", () => {
    vi.useFakeTimers();
    const signals = new EventEmitter();
    const exit = vi.fn();
    installShutdown(signals, hangingStop, createLogger("error", () => {}), exit);
    signals.emit("SIGTERM");
    signals.emit("SIGINT");
    expect(exit).toHaveBeenCalledWith(1);
  });

  // grammY's stop() resolves at once while start() is still retrying getMe, so a
  // resolved stop() does not prove the process is ending.
  it("still forces exit when stop resolves but the process stays alive", async () => {
    vi.useFakeTimers();
    const signals = new EventEmitter();
    const exit = vi.fn();
    installShutdown(signals, async () => {}, createLogger("error", () => {}), exit);
    signals.emit("SIGTERM");
    await vi.advanceTimersByTimeAsync(SHUTDOWN_GRACE_MS);
    expect(exit).toHaveBeenCalledWith(1);
  });

  it("does not keep the process alive with its exit timer", () => {
    const signals = new EventEmitter();
    const before = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
    installShutdown(signals, hangingStop, createLogger("error", () => {}), () => {});
    signals.emit("SIGTERM");
    const after = process.getActiveResourcesInfo().filter((r) => r === "Timeout").length;
    expect(after).toBe(before);
  });

  it("leaves Docker's 10 second stop timeout room for the grace period", () => {
    expect(SHUTDOWN_GRACE_MS).toBeLessThan(10_000);
  });
});

import type { EventEmitter } from "node:events";
import type { Logger } from "./logger.ts";

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

/** Below Docker's default 10 s stop timeout, so the exit is ours and not a SIGKILL. */
export const SHUTDOWN_GRACE_MS = 8_000;

/**
 * On the first SIGINT or SIGTERM, calls `stop`. If `stop` has not finished after
 * `SHUTDOWN_GRACE_MS` (grammY cannot cancel its startup retries while Telegram is
 * unreachable), or a second signal arrives, exits with code 1.
 */
export function installShutdown(
  signals: EventEmitter,
  stop: () => Promise<void>,
  logger: Logger,
  exit: (code: number) => void = (code) => process.exit(code),
): void {
  let stopping = false;
  for (const signal of SIGNALS) {
    signals.on(signal, () => {
      if (stopping) {
        logger.warn("shutdown_forced", { signal });
        exit(1);
        return;
      }
      stopping = true;
      logger.info("shutdown_requested", { signal });

      // Never cleared: grammY's stop() may resolve while start() is still retrying.
      // unref() lets the process end on its own when nothing else is pending.
      setTimeout(() => {
        logger.error("shutdown_timeout", { graceMs: SHUTDOWN_GRACE_MS });
        exit(1);
      }, SHUTDOWN_GRACE_MS).unref();

      stop().catch((error: unknown) =>
        logger.error("shutdown_failed", {
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    });
  }
}

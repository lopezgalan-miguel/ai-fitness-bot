import type { EventEmitter } from "node:events";
import type { Logger } from "./logger.ts";

const SIGNALS = ["SIGINT", "SIGTERM"] as const;

/** Calls `stop` once on the first SIGINT or SIGTERM; later signals are ignored. */
export function installShutdown(
  signals: EventEmitter,
  stop: () => Promise<void>,
  logger: Logger,
): void {
  let stopping = false;
  for (const signal of SIGNALS) {
    signals.on(signal, () => {
      if (stopping) return;
      stopping = true;
      logger.info("shutdown_requested", { signal });
      stop().catch((error: unknown) =>
        logger.error("shutdown_failed", { error: error instanceof Error ? error.message : String(error) }),
      );
    });
  }
}

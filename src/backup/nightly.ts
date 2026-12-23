import { formatReply } from "../agents/shared/speakers.ts";
import type { OutgoingMessage } from "../channels/channel.ts";
import { localIsoDate } from "../domain/dates.ts";
import { isQuiet, localTime, shiftDate } from "../domain/schedule.ts";
import type { Logger } from "../logger.ts";
import type { SerialQueue } from "../queue.ts";
import { quietHours, type Scheduler } from "../scheduler/scheduler.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";
import type { UsageRepo } from "../storage/repos/usage-repo.ts";

export type NightlyDeps = {
  /** Makes the copy of a local date. */
  backup: (date: string) => Promise<void>;
  /** Whether the copy of a date is already made. */
  hasBackup: (date: string) => boolean;
  usage: UsageRepo;
  settings: SettingsRepo;
  queue: SerialQueue;
  send: (message: OutgoingMessage) => Promise<void>;
  timezone: string;
  now?: () => Date;
  logger: Logger;
};

/** Local time of the copy, and of the summary of the day before in the log. */
const AT = "04:00";
const TICK_MS = 60_000;
const RETRY_MS = 3_600_000;

export const BACKUP_FAILED_NOTICE =
  "No he podido guardar la copia de seguridad de hoy. Tus datos siguen en su sitio y lo intentaré cada hora. " +
  "Si se repite, revisa la carpeta copias/ del servidor y el log (backup_failed).";

/** The nightly work: one copy a day, made up for at the start if the bot was off, and the day's use in the log. */
export function createNightly(deps: NightlyDeps): Scheduler {
  const { usage, settings, queue, timezone, logger } = deps;
  const now = deps.now ?? (() => new Date());
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let running: Promise<void> | null = null;
  /** The copy or the notice under way: what stopping waits for. */
  let busy: Promise<unknown> = Promise.resolve();
  let lastTry = -Infinity;
  let failed = false;
  let logged: string | null = null;
  let notified: string | null = null;

  function logUsage(due: string): void {
    if (logged === due) return;
    logged = due;
    const date = shiftDate(due, -1);
    for (const agent of usage.ofDay(date)) logger.info("daily_usage", { date, ...agent });
  }

  async function work(): Promise<void> {
    const at = now();
    const today = localIsoDate(at, timezone);
    const due = localTime(at, timezone) >= AT ? today : shiftDate(today, -1);
    if (deps.hasBackup(due)) return;
    if (at.getTime() - lastTry >= RETRY_MS) {
      lastTry = at.getTime();
      logUsage(due);
      try {
        await (busy = deps.backup(due));
        failed = false;
        lastTry = -Infinity;
        logger.info("backup_done", { date: due });
      } catch (error) {
        failed = true;
        logger.error("backup_failed", { date: due, detail: error instanceof Error ? error.message : typeof error });
      }
    }
    const mayNotify = () => !stopped && !isQuiet(localTime(now(), timezone), quietHours(settings));
    if (!failed || notified === due || !mayNotify()) return;
    await queue.run(async () => {
      // A long turn may have been running.
      if (!mayNotify()) return;
      await (busy = deps.send({ text: formatReply("manager", BACKUP_FAILED_NOTICE) }));
      notified = due;
    });
  }

  /** One at a time: a slow copy does not start another. */
  const tick = (): Promise<void> => {
    if (stopped) return Promise.resolve();
    running ??= work()
      .catch((error: unknown) => logger.error("nightly_failed", { error: error instanceof Error ? error.name : typeof error }))
      .finally(() => (running = null));
    return running;
  };

  return {
    tick,
    start() {
      timer = setInterval(() => void tick(), TICK_MS);
      timer.unref();
      void tick();
    },
    async stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      await busy.catch(() => undefined);
    },
  };
}

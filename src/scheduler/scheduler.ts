import type { ProposalTracker } from "../agents/shared/proposals.ts";
import { formatReply } from "../agents/shared/speakers.ts";
import type { OutgoingDocument, OutgoingMessage } from "../channels/channel.ts";
import { localIsoDate } from "../domain/dates.ts";
import { missingProfileFields } from "../domain/profile.ts";
import { reportRange } from "../domain/period-report.ts";
import { isQuiet, localTime, localTimeSchema, shiftDate, type QuietHours } from "../domain/schedule.ts";
import type { DateRange } from "../domain/checkin.ts";
import type { Logger } from "../logger.ts";
import type { SerialQueue } from "../queue.ts";
import { openCheckin, type CheckinsRepo } from "../storage/repos/checkins-repo.ts";
import type { MessageRepo } from "../storage/repos/message-repo.ts";
import type { Reminder, RemindersRepo } from "../storage/repos/reminders-repo.ts";
import type { SettingsRepo } from "../storage/repos/settings-repo.ts";
import { lastDueOf } from "./moved-checkin.ts";
import { checkinMessage, UNFINISHED_CHECKIN, REMINDER_NAMES, reminderMessage, type JobDeps, type NewCheckin, type ProactiveMessage } from "./jobs.ts";

export const PAUSE_SETTING = "proactive_paused";
export const QUIET_SETTING = "quiet_hours";
/** The author's choice, in local time; the user can change it by chat. */
export const DEFAULT_QUIET: QuietHours = { from: "22:00", to: "08:00" };

const TICK_MS = 30_000;
/** Enough for a restart to deploy a new version; later than that, a reminder is no longer useful. */
const GRACE_MS = 5 * 60_000;
/** A check-in or a report still makes sense a day or two late. */
const LONG_GRACE_MS = 48 * 3_600_000;
/** One finished by hand shortly before takes the place of the weekly one. */
const RECENT_CHECKIN_DAYS = 3;

export function quietHours(settings: SettingsRepo): QuietHours {
  const [from, to] = (settings.get(QUIET_SETTING) ?? "").split("-");
  return localTimeSchema.safeParse(from).success && localTimeSchema.safeParse(to).success
    ? { from: from as string, to: to as string }
    : DEFAULT_QUIET;
}

/** Opens the check-in and leaves its message in the history. Without sending it: for /checkin and the scheduler. */
export function recordCheckin(
  deps: { checkins: CheckinsRepo; messages: MessageRepo },
  text: string,
  { date, week }: NewCheckin,
  asked: string,
  now: Date,
): void {
  deps.checkins.open(date, week, now);
  rememberProactive(deps.messages, asked, text, now);
}

/** A history window starts with a user message, so what the bot sends on its own goes after a marker. */
function rememberProactive(messages: MessageRepo, marker: string, text: string, now: Date): void {
  messages.append(
    [
      { role: "user", message: { role: "user", content: marker } },
      { role: "assistant", message: { role: "assistant", content: text } },
    ],
    now,
  );
}

export type SchedulerDeps = JobDeps & {
  reminders: RemindersRepo;
  checkins: CheckinsRepo;
  settings: SettingsRepo;
  messages: MessageRepo;
  /** The report of some days, by code; without documents there is nothing to tell. */
  reports: (range: DateRange) => Promise<{ text: string; documents: OutgoingDocument[] }>;
  /** The queue of the turns: a message of the bot's own never lands in the middle of one. */
  queue: SerialQueue;
  send: (message: OutgoingMessage) => Promise<void>;
  /** What it asks to confirm counts as shown in the main chat. */
  proposals: Pick<ProposalTracker, "delivered">;
  now?: () => Date;
  logger: Logger;
};
export type Scheduler = { start(): void; stop(): Promise<void>; tick(): Promise<void> };

/** Sends what falls due: it reads the reminders on every tick, so changes and restarts need nothing else. */
export function createScheduler(deps: SchedulerDeps): Scheduler {
  const { reminders, checkins, settings, messages, queue, timezone, logger } = deps;
  const now = deps.now ?? (() => new Date());
  /** Found due and waiting for its turn in the queue. */
  const waiting = new Set<number>();
  const failing = new Set<number>();
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  let sending: Promise<void> = Promise.resolve();

  /** Send it, drop it for good, or leave it for a later tick. */
  function decide(reminder: Reminder, due: Date, ignoreQuiet: boolean, at: Date): "send" | "drop" | "wait" {
    if (settings.get(PAUSE_SETTING) !== null) return "drop";
    const late = at.getTime() - due.getTime();
    const keeps = reminder.type === "checkin" || reminder.type === "report";
    if (late > (keeps ? LONG_GRACE_MS : GRACE_MS)) return "drop";
    const quiet = isQuiet(localTime(at, timezone), quietHours(settings)) && !(ignoreQuiet && late <= GRACE_MS);
    if (quiet) return keeps ? "wait" : "drop";
    return "send";
  }

  function weeklyCheckin(at: Date): ProactiveMessage | null {
    if (missingProfileFields(deps.profiles.get()).length > 0) return null;
    const today = localIsoDate(at, timezone);
    const current = openCheckin(checkins, today);
    if (current?.status === "answered") return UNFINISHED_CHECKIN;
    const last = checkins.recent(1)[0];
    if (current?.date === today || (last !== undefined && last.date >= shiftDate(today, -RECENT_CHECKIN_DAYS))) return null;
    return checkinMessage(deps, at);
  }

  async function report({ schedule }: Reminder, due: Date): Promise<ProactiveMessage | null> {
    const { text, documents } = await deps.reports(reportRange(schedule, localIsoDate(due, timezone)));
    return documents.length === 0 ? null : { speaker: "manager", text, documents };
  }

  async function deliver(id: number, due: Date, at: Date): Promise<void> {
    if (stopped) return;
    // It may have been changed, deleted or paused in the turn that was running.
    const reminder = reminders.get(id);
    if (reminder === null || !reminder.active || Date.parse(reminder.since) >= due.getTime()) return;
    const last = lastDueOf(reminder, settings, at, timezone);
    if (last?.due.getTime() !== due.getTime()) return;
    const decision = decide(reminder, due, last.ignoreQuiet, at);
    if (decision === "wait") return;
    const { type } = reminder;
    /** Not marked: the next tick tries again while it is still in time. */
    const failed = (error: unknown) => {
      if (!failing.has(id)) logger.warn("proactive_send_failed", { type, error: error instanceof Error ? error.name : typeof error });
      failing.add(id);
    };
    let message: ProactiveMessage | null = null;
    try {
      if (decision === "send") message = type === "checkin" ? weeklyCheckin(at) : type === "report" ? await report(reminder, due) : reminderMessage(deps, reminder, at);
    } catch (error) {
      if (type !== "report") throw error;
      return failed(error);
    }
    if (message === null) {
      reminders.markRun(id, due);
      logger.info("proactive_skipped", { type, reason: decision === "drop" ? "late_quiet_or_paused" : "nothing_to_say" });
      return;
    }
    try {
      await deps.send({ text: formatReply(message.speaker, message.text), ...(message.documents === undefined ? {} : { documents: message.documents }) });
    } catch (error) {
      return failed(error);
    }
    failing.delete(id);
    reminders.markRun(id, due);
    const marker = `[Aviso automático: ${REMINDER_NAMES[type]}]`;
    if (message.checkin !== undefined) recordCheckin(deps, message.text, message.checkin, marker, at);
    else rememberProactive(messages, marker, message.text, at);
    deps.proposals.delivered("manager", (message.asksMeals ?? []).map((meal) => ({ kind: "meal", id: meal })));
    logger.info("proactive_sent", { type });
  }

  async function tick(): Promise<void> {
    if (stopped) return;
    const at = now();
    const found = reminders.list().flatMap((reminder) => {
      if (!reminder.active || waiting.has(reminder.id)) return [];
      const due = lastDueOf(reminder, settings, at, timezone)?.due;
      return due === undefined || due.getTime() <= Date.parse(reminder.since) ? [] : [{ id: reminder.id, due }];
    });
    await Promise.all(
      found.map(async ({ id, due }) => {
        waiting.add(id);
        try {
          await queue.run(() => (sending = deliver(id, due, at)));
        } catch (error) {
          logger.error("proactive_failed", { error: error instanceof Error ? error.name : typeof error });
        } finally {
          waiting.delete(id);
        }
      }),
    );
  }

  const run = () =>
    void tick().catch((error: unknown) => logger.error("proactive_failed", { error: error instanceof Error ? error.name : typeof error }));

  return {
    tick,
    start() {
      timer = setInterval(run, TICK_MS);
      timer.unref();
      logger.info("scheduler_started", { reminders: reminders.list().filter((r) => r.active).length });
      run();
    },
    /** Sends nothing more, and waits for a message on its way to be recorded. */
    async stop() {
      stopped = true;
      if (timer !== null) clearInterval(timer);
      await sending.catch(() => undefined);
    },
  };
}

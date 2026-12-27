import type { Channel } from "./channels/channel.ts";
import type { createCoach } from "./app.ts";
import type { Logger } from "./logger.ts";
import type { SpecialistChat } from "./specialist-coach.ts";

/** How long closing waits for a specialist's bot: one that Telegram never answered may not end. */
const SPECIALIST_STOP_MS = 5_000;

type RunOptions = {
  coach: Pick<ReturnType<typeof createCoach>, "handler" | "scheduler" | "close"> & Partial<Pick<ReturnType<typeof createCoach>, "specialists">>;
  channel: Channel;
  chatId: number;
  /** The specialists' own bots. One that fails is logged, and the rest go on. */
  specialists?: Partial<Record<SpecialistChat, Channel>>;
  logger?: Logger;
};

/**
 * Runs the coach on a channel until it stops: what the user writes and what the bot sends on its own.
 * The database closes last, once nothing else can write to it.
 */
export function runCoach({ coach, channel, chatId, specialists = {}, logger }: RunOptions) {
  const scheduler = coach.scheduler((message) => channel.send(chatId, message));
  const bots = Object.entries(specialists) as [SpecialistChat, Channel][];
  const failed = (chat: SpecialistChat) => (error: unknown) =>
    logger?.error("specialist_bot_failed", {
      chat,
      error: error instanceof Error ? error.name : typeof error,
      detail: error instanceof Error ? error.message : undefined,
    });
  const stopSpecialists = () => Promise.all(bots.map(([chat, bot]) => bot.stop().catch(failed(chat))));
  const run = async () => {
    let running: Promise<void>[] = [];
    try {
      scheduler.start();
      running = bots.map(async ([chat, bot]) => {
        const handler = coach.specialists?.[chat];
        if (handler !== undefined) await bot.start(handler).catch(failed(chat));
      });
      await channel.start(coach.handler);
    } finally {
      await scheduler.stop();
      if (bots.length > 0) {
        let timer: NodeJS.Timeout | undefined;
        const grace = new Promise<void>((resolve) => (timer = setTimeout(resolve, SPECIALIST_STOP_MS)));
        await Promise.race([Promise.all([stopSpecialists(), ...running]), grace]);
        clearTimeout(timer);
      }
      coach.close();
    }
  };
  return {
    done: run(),
    stop: async () => {
      await scheduler.stop();
      await Promise.all([channel.stop(), stopSpecialists()]);
    },
  };
}

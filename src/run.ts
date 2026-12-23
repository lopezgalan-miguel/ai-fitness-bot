import type { Channel } from "./channels/channel.ts";
import type { createCoach } from "./app.ts";

/**
 * Runs the coach on a channel until it stops: what the user writes and what the bot sends on its own.
 * The database closes last, once nothing else can write to it.
 */
export function runCoach({ coach, channel, chatId }: { coach: ReturnType<typeof createCoach>; channel: Channel; chatId: number }) {
  const scheduler = coach.scheduler((message) => channel.send(chatId, message));
  const run = async () => {
    try {
      scheduler.start();
      await channel.start(coach.handler);
    } finally {
      await scheduler.stop();
      coach.close();
    }
  };
  return {
    done: run(),
    stop: async () => {
      await scheduler.stop();
      await channel.stop();
    },
  };
}

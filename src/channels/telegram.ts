import { Bot, BotError, type BotConfig, type Context } from "grammy";
import type { Logger } from "../logger.ts";
import type { Channel, MessageHandler } from "./channel.ts";
import { splitMessage } from "./split.ts";

export const NON_TEXT_REPLY = "Por ahora solo entiendo mensajes de texto.";

/** Telegram shows "typing…" for about 5 s per request, so it is renewed while the turn runs. */
const TYPING_INTERVAL_MS = 4_000;

export type TelegramChannelOptions = {
  token: string;
  allowedUserId: number;
  logger: Logger;
  botConfig?: BotConfig<Context>;
  /** Called after every successful `getUpdates`: proof that long polling is alive. */
  onPoll?: () => void;
};

/** Logs a failed update with the error's name and description only, never user content. */
export function handleBotError(err: unknown, logger: Logger): void {
  const cause = err instanceof BotError ? err.error : err;
  const updateId = err instanceof BotError ? err.ctx.update.update_id : undefined;
  logger.error("update_failed", {
    error: cause instanceof Error ? cause.name : typeof cause,
    detail: cause instanceof Error ? cause.message : undefined,
    updateId,
  });
}

export class TelegramChannel implements Channel {
  readonly bot: Bot;
  private readonly logger: Logger;
  private installed = false;

  constructor({ token, allowedUserId, logger, botConfig, onPoll }: TelegramChannelOptions) {
    this.logger = logger;
    this.bot = new Bot(token, botConfig);

    if (onPoll) {
      this.bot.api.config.use(async (prev, method, payload, signal) => {
        const response = await prev(method, payload, signal);
        if (method === "getUpdates" && response.ok) {
          // A failing heartbeat must never cost the updates it came with.
          try {
            onPoll();
          } catch (error) {
            logger.warn("heartbeat_failed", {
              detail: error instanceof Error ? error.message : String(error),
            });
          }
        }
        return response;
      });
    }

    // Whitelist: must stay the first middleware. Anything that is not the allowed
    // user in a private chat stops here, without a reply.
    this.bot.use(async (ctx, next) => {
      const fromId = ctx.from?.id;
      if (fromId !== allowedUserId) {
        if (fromId !== undefined) logger.warn("unauthorized_update", { fromId });
        return;
      }
      if (ctx.chat !== undefined && ctx.chat.type !== "private") {
        logger.debug("non_private_chat_ignored", { chatType: ctx.chat.type });
        return;
      }
      await next();
    });

    this.bot.catch((err) => handleBotError(err, logger));
  }

  /** Registers the message handler. `start` calls it; tests call it directly. */
  install(handler: MessageHandler): void {
    if (this.installed) throw new Error("TelegramChannel: handler already installed");
    this.installed = true;

    this.bot.on("message:text", async (ctx) => {
      const showTyping = () => {
        ctx.replyWithChatAction("typing").catch(() => {
          // Cosmetic only: a failed indicator must never block the reply.
        });
      };
      showTyping();
      const typing = setInterval(showTyping, TYPING_INTERVAL_MS);
      let reply: string | null;
      try {
        reply = await handler({
          userId: ctx.from.id,
          chatId: ctx.chat.id,
          text: ctx.message.text,
          receivedAt: new Date(ctx.message.date * 1000),
        });
      } finally {
        clearInterval(typing);
      }
      if (reply === null) return;
      for (const chunk of splitMessage(reply)) await ctx.reply(chunk);
    });

    this.bot.on("message", (ctx) => ctx.reply(NON_TEXT_REPLY));
  }

  async start(handler: MessageHandler): Promise<void> {
    this.install(handler);
    await this.bot.start({
      onStart: (info) => this.logger.info("telegram_polling_started", { botUsername: info.username }),
    });
  }

  async stop(): Promise<void> {
    await this.bot.stop();
  }
}

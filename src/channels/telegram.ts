import { Bot, BotError, InputFile, Keyboard, type BotConfig, type Context } from "grammy";
import type { Logger } from "../logger.ts";
import { asOutgoing, type Channel, type IncomingMessage, type MessageHandler, type OutgoingMessage } from "./channel.ts";
import { splitMessage } from "./split.ts";

export const NON_TEXT_REPLY = "Por ahora solo entiendo mensajes de texto.";
export const FILE_REFUSED_REPLY = "Solo puedo leer archivos .txt pequeños, como el formulario del perfil.";

export const FILE_DOWNLOAD_FAILED_REPLY = "No he podido descargar el archivo; vuelve a enviarlo en un momento.";

/** A filled profile form is about 2 KB; anything far bigger is not one. */
const MAX_TEXT_FILE_BYTES = 20_000;

/** Telegram shows "typing…" for about 5 s per request, so it is renewed while the turn runs. */
const TYPING_INTERVAL_MS = 4_000;

export type TelegramChannelOptions = {
  token: string;
  allowedUserId: number;
  logger: Logger;
  botConfig?: BotConfig<Context>;
  /** Called after every successful `getUpdates`: proof that long polling is alive. */
  onPoll?: () => void;
  /** Downloads a file Telegram holds, by its `file_path`; replaceable in tests. */
  downloadFile?: (filePath: string) => Promise<string>;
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

function replyMarkup(keyboard: OutgoingMessage["keyboard"]) {
  if (keyboard === undefined) return undefined;
  if (keyboard === "remove") return { remove_keyboard: true as const };
  const markup = new Keyboard();
  keyboard.buttons.forEach((button, i) => {
    if (i > 0) markup.row();
    if (button.webAppUrl === undefined) markup.text(button.text);
    else markup.webApp(button.text, button.webAppUrl);
  });
  return markup.resized().persistent();
}

export class TelegramChannel implements Channel {
  readonly bot: Bot;
  private readonly logger: Logger;
  private readonly downloadFile: (filePath: string) => Promise<string>;
  private installed = false;

  constructor({ token, allowedUserId, logger, botConfig, onPoll, downloadFile }: TelegramChannelOptions) {
    this.logger = logger;
    this.bot = new Bot(token, botConfig);
    this.downloadFile =
      downloadFile ??
      (async (filePath) => {
        const response = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error(`Descarga fallida (${response.status})`);
        return response.text();
      });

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

    const run = async (ctx: Context, msg: IncomingMessage) => {
      const showTyping = () => {
        ctx.replyWithChatAction("typing").catch(() => {
          // Cosmetic only: a failed indicator must never block the reply.
        });
      };
      showTyping();
      const typing = setInterval(showTyping, TYPING_INTERVAL_MS);
      let reply: OutgoingMessage | string | null;
      try {
        reply = await handler(msg);
      } finally {
        clearInterval(typing);
      }
      if (reply === null) return;
      const { text, keyboard, documents = [] } = asOutgoing(reply);
      const chunks = splitMessage(text);
      for (const [i, chunk] of chunks.entries()) {
        // The keyboard goes with the last chunk, the one the user reads last.
        const markup = i === chunks.length - 1 ? replyMarkup(keyboard) : undefined;
        await ctx.reply(chunk, markup === undefined ? {} : { reply_markup: markup });
      }
      for (const document of documents) {
        const bytes = typeof document.content === "string" ? Buffer.from(document.content, "utf8") : document.content;
        await ctx.replyWithDocument(new InputFile(bytes, document.name));
      }
    };
    const base = (ctx: Context & { from: { id: number }; chat: { id: number }; message: { date: number } }) => ({
      userId: ctx.from.id,
      chatId: ctx.chat.id,
      receivedAt: new Date(ctx.message.date * 1000),
    });

    this.bot.on("message:text", (ctx) => run(ctx, { ...base(ctx), text: ctx.message.text }));

    // Sent by the profile form (Mini App) opened from a keyboard button.
    this.bot.on("message:web_app_data", (ctx) =>
      run(ctx, { ...base(ctx), text: "", attachment: { kind: "form", data: ctx.message.web_app_data.data } }),
    );

    this.bot.on("message:document", async (ctx) => {
      const doc = ctx.message.document;
      const isText = doc.mime_type === "text/plain" || (doc.file_name ?? "").toLowerCase().endsWith(".txt");
      if (!isText || (doc.file_size ?? Infinity) > MAX_TEXT_FILE_BYTES) {
        await ctx.reply(FILE_REFUSED_REPLY);
        return;
      }
      let content: string;
      try {
        const file = await ctx.getFile();
        if (file.file_path === undefined) throw new Error("Sin file_path");
        content = await this.downloadFile(file.file_path);
      } catch (error) {
        this.logger.error("file_download_failed", { error: error instanceof Error ? error.name : typeof error });
        await ctx.reply(FILE_DOWNLOAD_FAILED_REPLY);
        return;
      }
      await run(ctx, { ...base(ctx), text: "", attachment: { kind: "file", name: doc.file_name ?? "archivo.txt", content } });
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

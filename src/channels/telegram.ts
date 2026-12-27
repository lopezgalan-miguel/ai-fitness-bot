import { Bot, BotError, InputFile, Keyboard, type BotConfig, type Context } from "grammy";
import type { Logger } from "../logger.ts";
import { asOutgoing, type Channel, type IncomingMessage, type MessageHandler, type OutgoingMessage } from "./channel.ts";
import { SerialQueue } from "../queue.ts";
import { splitMessage } from "./split.ts";

export const NON_TEXT_REPLY = "Por ahora entiendo mensajes de texto, audios y fotos.";
export const FILE_REFUSED_REPLY = "Solo puedo leer archivos .txt pequeños, como el formulario del perfil.";

export const FILE_DOWNLOAD_FAILED_REPLY = "No he podido descargar el archivo; vuelve a enviarlo en un momento.";
export const AUDIO_REFUSED_REPLY = "Ese audio es demasiado largo: puedo escuchar hasta 5 minutos. Mándamelo en partes.";
export const AUDIO_DOWNLOAD_FAILED_REPLY = "No he podido descargar el audio; vuelve a enviarlo en un momento.";
export const PHOTO_DOWNLOAD_FAILED_REPLY = "No he podido descargar la foto; vuelve a enviarla en un momento.";

/**
 * The biggest side of the photo size sent to the vision model: larger images are scaled down by the
 * providers anyway, so a bigger download only costs time.
 */
const MAX_PHOTO_SIDE = 1600;

type PhotoSize = { file_id: string; width: number; height: number };

/** The largest size whose longer side fits MAX_PHOTO_SIDE; if none fits, the smallest. Sizes come smallest first. */
export function pickPhotoSize<T extends PhotoSize>(sizes: readonly T[]): T | undefined {
  const fitting = sizes.filter((size) => Math.max(size.width, size.height) <= MAX_PHOTO_SIDE);
  return fitting.at(-1) ?? sizes[0];
}

/** A filled profile form is about 2 KB; anything far bigger is not one. */
const MAX_TEXT_FILE_BYTES = 20_000;

/** Five minutes is far more than any message to the bot; a voice note that long weighs about 1 MB. */
const MAX_AUDIO_SECONDS = 300;
const MAX_AUDIO_BYTES = 10_000_000;

/** Telegram shows "typing…" for about 5 s per request, so it is renewed while the turn runs. */
const TYPING_INTERVAL_MS = 4_000;
const SEND_TIMEOUT_MS = 30_000;
type ApiSignal = Parameters<Bot["api"]["sendMessage"]>[3];

export type TelegramChannelOptions = {
  token: string;
  allowedUserId: number;
  logger: Logger;
  botConfig?: BotConfig<Context>;
  /** Called after every successful `getUpdates`: proof that long polling is alive. */
  onPoll?: () => void;
  /** Downloads a file Telegram holds, by its `file_path`; replaceable in tests. */
  downloadFile?: (filePath: string) => Promise<string>;
  /** The same, as bytes: for photos. */
  downloadBinary?: (filePath: string) => Promise<Uint8Array>;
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
  private readonly downloadBinary: (filePath: string) => Promise<Uint8Array>;
  private installed = false;
  /** One message at a time: a reminder never lands between the parts of a long reply. */
  private readonly outbox = new SerialQueue();

  constructor({ token, allowedUserId, logger, botConfig, onPoll, downloadFile, downloadBinary }: TelegramChannelOptions) {
    this.logger = logger;
    this.bot = new Bot(token, botConfig);
    const download = async (filePath: string) => {
      const response = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`, {
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`Descarga fallida (${response.status})`);
      return response;
    };
    this.downloadFile = downloadFile ?? (async (filePath) => (await download(filePath)).text());
    this.downloadBinary = downloadBinary ?? (async (filePath) => new Uint8Array(await (await download(filePath)).arrayBuffer()));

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
      await this.deliver(msg.chatId, asOutgoing(reply));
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

    // A photo goes to the handler in memory, with its caption as text; it is never written to disk.
    this.bot.on("message:photo", async (ctx) => {
      const size = pickPhotoSize(ctx.message.photo);
      let data: Uint8Array;
      try {
        if (size === undefined) throw new Error("Sin tamaños");
        const file = await ctx.api.getFile(size.file_id);
        if (file.file_path === undefined) throw new Error("Sin file_path");
        data = await this.downloadBinary(file.file_path);
      } catch (error) {
        this.logger.error("photo_download_failed", { error: error instanceof Error ? error.name : typeof error });
        await ctx.reply(PHOTO_DOWNLOAD_FAILED_REPLY);
        return;
      }
      // Telegram re-encodes every photo it receives as JPEG.
      await run(ctx, { ...base(ctx), text: ctx.message.caption ?? "", image: { data, mediaType: "image/jpeg" } });
    });

    // A voice note, or an audio file forwarded from another app: in memory, like the photos.
    this.bot.on(["message:voice", "message:audio"], async (ctx) => {
      const audio = ctx.message.voice ?? ctx.message.audio;
      if (audio === undefined) return;
      if (audio.duration > MAX_AUDIO_SECONDS || (audio.file_size ?? 0) > MAX_AUDIO_BYTES) {
        await ctx.reply(AUDIO_REFUSED_REPLY);
        return;
      }
      let data: Uint8Array;
      try {
        const file = await ctx.api.getFile(audio.file_id);
        if (file.file_path === undefined) throw new Error("Sin file_path");
        data = await this.downloadBinary(file.file_path);
      } catch (error) {
        this.logger.error("audio_download_failed", { error: error instanceof Error ? error.name : typeof error });
        await ctx.reply(AUDIO_DOWNLOAD_FAILED_REPLY);
        return;
      }
      await run(ctx, { ...base(ctx), text: ctx.message.caption ?? "", audio: { data } });
    });

    this.bot.on("message", (ctx) => ctx.reply(NON_TEXT_REPLY));
  }

  private deliver(chatId: number, message: OutgoingMessage, timeoutMs?: number): Promise<void> {
    return this.outbox.run(() => this.write(chatId, message, timeoutMs));
  }

  private async write(chatId: number, { text, keyboard, documents = [], onDelivered }: OutgoingMessage, timeoutMs?: number): Promise<void> {
    // grammY types its signals with a polyfill of the standard one.
    const signal = () => (timeoutMs === undefined ? undefined : (AbortSignal.timeout(timeoutMs) as unknown as ApiSignal));
    const chunks = splitMessage(text);
    for (const [i, chunk] of chunks.entries()) {
      // The keyboard goes with the last chunk, the one the user reads last.
      const markup = i === chunks.length - 1 ? replyMarkup(keyboard) : undefined;
      await this.bot.api.sendMessage(chatId, chunk, markup === undefined ? {} : { reply_markup: markup }, signal());
    }
    onDelivered?.();
    for (const document of documents) {
      const bytes = typeof document.content === "string" ? Buffer.from(document.content, "utf8") : document.content;
      await this.bot.api.sendDocument(chatId, new InputFile(bytes, document.name), {}, signal());
    }
  }

  /** With a time limit: it holds the queue of the turns while it waits for Telegram. */
  async send(chatId: number, message: OutgoingMessage): Promise<void> {
    await this.deliver(chatId, message, SEND_TIMEOUT_MS);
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

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, extname, join } from "node:path";
import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import { asOutgoing, type Channel, type IncomingMessage, type MessageHandler, type OutgoingMessage } from "./channel.ts";

const EXIT = "/salir";
const ATTACH = /^\/archivo\s+(.+)$/;
const MAX_FILE_BYTES = 20_000;
const PHOTO = /^\/foto\s+(\S+)(?:\s+(.*))?$/;
const AUDIO = /^\/audio\s+(\S+)$/;
const AUDIO_FILE = /\.(ogg|oga|mp3|m4a|wav)$/i;
const MAX_PHOTO_BYTES = 10_000_000;
const IMAGE_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

type ConsoleOptions = { input: Readable; output: Writable; userId: number; documentDir: string; now?: () => Date };

/**
 * Terminal chat for development: each line is a message from the user and the reply is printed
 * below it, one at a time and in order. Documents are saved to `documentDir`; `/archivo <ruta>`
 * attaches a file, `/foto <ruta> [pie]` sends a photo and `/audio <ruta>` a voice note. `/salir` or the end of input stops it.
 */
export class ConsoleChannel implements Channel {
  private readonly opts: ConsoleOptions;
  private stopRequested = false;
  private closeReader: (() => void) | null = null;

  constructor(opts: ConsoleOptions) {
    this.opts = opts;
  }

  private print(reply: OutgoingMessage | string): void {
    const { output, documentDir } = this.opts;
    const { text, keyboard, documents = [], onDelivered } = asOutgoing(reply);
    output.write(`\nbot> ${text}\n`);
    onDelivered?.();
    if (keyboard !== undefined && keyboard !== "remove") {
      const buttons = keyboard.buttons.map((b) =>
        b.webAppUrl === undefined ? `«${b.text}»` : `«${b.text}» (formulario, solo en Telegram)`,
      );
      output.write(`     Botones: ${buttons.join(", ")}. Escribe el texto de un botón para pulsarlo.\n`);
    }
    for (const document of documents) {
      const path = join(documentDir, document.name);
      writeFileSync(path, document.content);
      // Only a text file (the profile form) is meant to be edited and sent back.
      const back = typeof document.content === "string" ? ` Edítalo y envíalo con /archivo ${path}` : "";
      output.write(`     Archivo guardado en ${path}.${back}\n`);
    }
    output.write("\n");
  }

  private attachment(path: string): IncomingMessage["attachment"] | string {
    if (!existsSync(path)) return `No encuentro ${path}.`;
    const content = readFileSync(path, "utf8");
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) return "Ese archivo es demasiado grande para un formulario.";
    return { kind: "file", name: basename(path), content };
  }

  private photo(path: string): IncomingMessage["image"] | string {
    const mediaType = IMAGE_TYPES[extname(path).toLowerCase()];
    if (mediaType === undefined) return `${path} no es una imagen (.jpg, .png o .webp).`;
    if (!existsSync(path)) return `No encuentro ${path}.`;
    const data = new Uint8Array(readFileSync(path));
    if (data.byteLength > MAX_PHOTO_BYTES) return "Esa foto es demasiado grande.";
    return { data, mediaType };
  }

  private audio(path: string): IncomingMessage["audio"] | string {
    if (!AUDIO_FILE.test(path)) return `${path} no es un audio (.ogg, .mp3, .m4a o .wav).`;
    if (!existsSync(path)) return `No encuentro ${path}.`;
    return { data: new Uint8Array(readFileSync(path)) };
  }

  async start(handler: MessageHandler): Promise<void> {
    const { input, output, userId } = this.opts;
    const now = this.opts.now ?? (() => new Date());
    const reader = createInterface({ input, terminal: false });
    this.closeReader = () => reader.close();
    output.write(`Chat de desarrollo. Escribe /start para empezar y ${EXIT} para terminar.\n\ntú> `);
    for await (const line of reader) {
      const text = line.trim();
      if (text === EXIT || this.stopRequested) break;
      const photo = PHOTO.exec(text);
      const voice = AUDIO.exec(text);
      if (voice !== null) {
        const audio = this.audio(voice[1]!);
        if (typeof audio === "string") output.write(`\n${audio}\n\n`);
        else {
          const reply = await handler({ userId, chatId: userId, text: "", receivedAt: now(), audio });
          if (reply !== null) this.print(reply);
        }
      } else if (photo !== null) {
        const image = this.photo(photo[1]!);
        if (typeof image === "string") output.write(`\n${image}\n\n`);
        else {
          const reply = await handler({ userId, chatId: userId, text: photo[2]?.trim() ?? "", receivedAt: now(), image });
          if (reply !== null) this.print(reply);
        }
      } else if (text !== "") {
        const attach = ATTACH.exec(text);
        const attachment = attach === null ? undefined : this.attachment(attach[1]!.trim());
        if (typeof attachment === "string") {
          output.write(`\n${attachment}\n\n`);
        } else {
          const msg: IncomingMessage = { userId, chatId: userId, text: attachment ? "" : text, receivedAt: now() };
          const reply = await handler(attachment ? { ...msg, attachment } : msg);
          if (reply !== null) this.print(reply);
        }
      }
      output.write("tú> ");
    }
    reader.close();
    output.write("\n");
  }

  async send(_chatId: number, message: OutgoingMessage): Promise<void> {
    this.print(message);
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.closeReader?.();
  }
}

import { createInterface } from "node:readline";
import type { Readable, Writable } from "node:stream";
import type { Channel, MessageHandler } from "./channel.ts";

const EXIT = "/salir";

/**
 * Terminal chat for development: each line is a message from the user and the reply is printed
 * below it. Lines are answered one at a time, in order. `/salir` or the end of input stops it.
 */
export class ConsoleChannel implements Channel {
  private readonly opts: { input: Readable; output: Writable; userId: number; now?: () => Date };
  private stopRequested = false;
  private closeReader: (() => void) | null = null;

  constructor(opts: { input: Readable; output: Writable; userId: number; now?: () => Date }) {
    this.opts = opts;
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
      if (text === "") {
        output.write("tú> ");
        continue;
      }
      const reply = await handler({ userId, chatId: userId, text, receivedAt: now() });
      if (reply !== null) output.write(`\nbot> ${reply}\n\n`);
      output.write("tú> ");
    }
    reader.close();
    output.write("\n");
  }

  async stop(): Promise<void> {
    this.stopRequested = true;
    this.closeReader?.();
  }
}

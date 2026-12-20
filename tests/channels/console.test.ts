import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "../../src/channels/channel.ts";
import { ConsoleChannel } from "../../src/channels/console.ts";

function setup() {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk) => (printed += String(chunk)));
  const channel = new ConsoleChannel({ input, output, userId: 1, now: () => new Date("2026-01-15T10:00:00Z") });
  return { channel, input, printed: () => printed };
}

describe("ConsoleChannel", () => {
  it("passes each line to the handler as the user's message and prints the reply", async () => {
    const received: IncomingMessage[] = [];
    const { channel, input, printed } = setup();
    const done = channel.start((msg) => (received.push(msg), Promise.resolve(`eco: ${msg.text}`)));
    input.end("/start\n  \nHola\n");
    await done;
    expect(received.map((m) => m.text)).toEqual(["/start", "Hola"]);
    expect(received[0]).toMatchObject({ userId: 1, chatId: 1, receivedAt: new Date("2026-01-15T10:00:00Z") });
    expect(printed()).toContain("eco: /start");
    expect(printed()).toContain("eco: Hola");
  });

  it("answers one message at a time, in order", async () => {
    const order: string[] = [];
    const { channel, input } = setup();
    const done = channel.start(async (msg) => {
      order.push(`inicio ${msg.text}`);
      await new Promise((r) => setTimeout(r, msg.text === "uno" ? 20 : 0));
      order.push(`fin ${msg.text}`);
      return null;
    });
    input.end("uno\ndos\n");
    await done;
    expect(order).toEqual(["inicio uno", "fin uno", "inicio dos", "fin dos"]);
  });

  it("stops on /salir without sending it to the handler", async () => {
    const received: string[] = [];
    const { channel, input } = setup();
    const done = channel.start(async (msg) => (received.push(msg.text), null));
    input.write("Hola\n/salir\n");
    await done;
    expect(received).toEqual(["Hola"]);
  });
});

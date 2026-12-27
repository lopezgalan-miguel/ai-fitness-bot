import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, it } from "vitest";
import type { IncomingMessage } from "../../src/channels/channel.ts";
import { ConsoleChannel } from "../../src/channels/console.ts";

function setup(documentDir = mkdtempSync(join(tmpdir(), "chat-"))) {
  const input = new PassThrough();
  const output = new PassThrough();
  let printed = "";
  output.on("data", (chunk) => (printed += String(chunk)));
  const channel = new ConsoleChannel({ input, output, userId: 1, documentDir, now: () => new Date("2026-01-15T10:00:00Z") });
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

describe("ConsoleChannel: files and buttons", () => {
  it("saves a document to disk and says how to send it back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-"));
    const { channel, input, printed } = setup(dir);
    const done = channel.start(async () => ({ text: "Te lo mando.", documents: [{ name: "perfil.txt", content: "FORMULARIO" }] }));
    input.end("No se abre el formulario\n");
    await done;
    expect(readFileSync(join(dir, "perfil.txt"), "utf8")).toBe("FORMULARIO");
    expect(printed()).toContain(`/archivo ${join(dir, "perfil.txt")}`);
  });

  it("saves binary documents, several in one reply, to the document folder", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-"));
    const { channel, input, printed } = setup(dir);
    const pdf = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x00, 0xff]);
    const done = channel.start(async () => ({
      text: "Aquí tienes tus planes.",
      documents: [
        { name: "dieta-v3.pdf", content: pdf },
        { name: "rutina-v2.pdf", content: pdf },
      ],
    }));
    input.end("/pdf\n");
    await done;
    expect(new Uint8Array(readFileSync(join(dir, "dieta-v3.pdf")))).toEqual(pdf);
    expect(new Uint8Array(readFileSync(join(dir, "rutina-v2.pdf")))).toEqual(pdf);
    expect(printed()).toContain(`Archivo guardado en ${join(dir, "rutina-v2.pdf")}`);
    expect(printed()).not.toContain("/archivo");
  });

  it("attaches a file with /archivo <ruta>", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-"));
    writeFileSync(join(dir, "perfil.txt"), "FORMULARIO DE PERFIL\nAltura: 170");
    const received: IncomingMessage[] = [];
    const { channel, input } = setup(dir);
    const done = channel.start(async (msg) => (received.push(msg), null));
    input.end(`/archivo ${join(dir, "perfil.txt")}\n/archivo ${join(dir, "no-existe.txt")}\n`);
    await done;
    expect(received).toEqual([
      expect.objectContaining({ text: "", attachment: { kind: "file", name: "perfil.txt", content: "FORMULARIO DE PERFIL\nAltura: 170" } }),
    ]);
  });

  it("sends a photo with /foto <ruta> and an optional caption, and refuses what is not an image", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-"));
    writeFileSync(join(dir, "plato.jpg"), Buffer.from([0xff, 0xd8, 0xff]));
    writeFileSync(join(dir, "notas.txt"), "hola");
    const received: IncomingMessage[] = [];
    const { channel, input, printed } = setup(dir);
    const done = channel.start(async (msg) => (received.push(msg), null));
    input.end(`/foto ${join(dir, "plato.jpg")} comida de hoy\n/foto ${join(dir, "notas.txt")}\n`);
    await done;
    expect(received).toEqual([
      expect.objectContaining({ text: "comida de hoy", image: { data: new Uint8Array([0xff, 0xd8, 0xff]), mediaType: "image/jpeg" } }),
    ]);
    expect(printed()).toContain("no es una imagen");
  });

  it("sends an audio with /audio <ruta>, and refuses what is not one", async () => {
    const dir = mkdtempSync(join(tmpdir(), "chat-"));
    writeFileSync(join(dir, "nota.ogg"), Buffer.from("OggS"));
    writeFileSync(join(dir, "notas.txt"), "hola");
    const received: IncomingMessage[] = [];
    const { channel, input, printed } = setup(dir);
    const done = channel.start(async (msg) => (received.push(msg), null));
    input.end(`/audio ${join(dir, "nota.ogg")}\n/audio ${join(dir, "notas.txt")}\n/audio ${join(dir, "no.ogg")}\n`);
    await done;
    expect(received).toEqual([expect.objectContaining({ text: "", audio: { data: new Uint8Array(Buffer.from("OggS")) } })]);
    expect(printed()).toContain("no es un audio");
    expect(printed()).toContain("No encuentro");
  });

  it("lists the buttons the user can type, and says the Mini App only opens in Telegram", async () => {
    const { channel, input, printed } = setup();
    const done = channel.start(async () => ({
      text: "Rellena tu perfil.",
      keyboard: { buttons: [{ text: "📝 Rellenar mi perfil", webAppUrl: "https://example.org/p" }, { text: "No se abre el formulario" }] },
    }));
    input.end("/start\n");
    await done;
    expect(printed()).toMatch(/Rellenar mi perfil.*solo en Telegram/);
    expect(printed()).toContain("«No se abre el formulario»");
  });
});

describe("send", () => {
  it("prints what the bot sends on its own", async () => {
    const { channel, printed } = setup();
    await channel.send(1, { text: "Hora de comer" });
    expect(printed()).toContain("bot> Hora de comer");
  });
});

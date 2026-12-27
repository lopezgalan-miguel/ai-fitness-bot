import { GrammyError } from "grammy";
import { describe, expect, it, vi } from "vitest";
import type { IncomingMessage, MessageHandler, OutgoingMessage } from "../../src/channels/channel.ts";
import { AUDIO_DOWNLOAD_FAILED_REPLY, AUDIO_REFUSED_REPLY, FILE_REFUSED_REPLY, handleBotError, NON_TEXT_REPLY, PHOTO_DOWNLOAD_FAILED_REPLY, TelegramChannel } from "../../src/channels/telegram.ts";
import { createLogger } from "../../src/logger.ts";
import {
  ALLOWED_USER_ID,
  createFakeTelegram,
  messageUpdate,
  STRANGER_USER_ID,
  TEST_TOKEN,
} from "../helpers/fake-telegram.ts";

function setup(
  handler: MessageHandler = async (msg) => msg.text,
  onPoll?: () => void,
  extra: {
    respond?: Parameters<typeof createFakeTelegram>[0];
    downloadFile?: (path: string) => Promise<string>;
    downloadBinary?: (path: string) => Promise<Uint8Array>;
  } = {},
) {
  const telegram = createFakeTelegram(extra.respond);
  const logLines: string[] = [];
  const logger = createLogger("debug", (line) => logLines.push(line));
  const channel = new TelegramChannel({
    token: TEST_TOKEN,
    allowedUserId: ALLOWED_USER_ID,
    logger,
    botConfig: telegram.botConfig,
    ...(onPoll ? { onPoll } : {}),
    ...(extra.downloadFile ? { downloadFile: extra.downloadFile } : {}),
    ...(extra.downloadBinary ? { downloadBinary: extra.downloadBinary } : {}),
  });
  channel.install(handler);
  const logs = () => logLines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { channel, telegram, logs, logLines };
}

describe("TelegramChannel", () => {
  it("replies to a text message from the allowed user in a private chat", async () => {
    const { channel, telegram } = setup();
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.sent()).toEqual([
      { method: "sendMessage", payload: { chat_id: ALLOWED_USER_ID, text: "hola" } },
    ]);
  });

  it("passes the handler an IncomingMessage built from the update", async () => {
    const received: IncomingMessage[] = [];
    const { channel } = setup(async (msg) => {
      received.push(msg);
      return null;
    });
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(received).toEqual([
      {
        userId: ALLOWED_USER_ID,
        chatId: ALLOWED_USER_ID,
        text: "hola",
        receivedAt: new Date(1_768_473_000 * 1000),
      },
    ]);
  });

  it("ignores a stranger without any API call and logs the attempt without its content", async () => {
    const handler = vi.fn<MessageHandler>(async () => "nunca");
    const { channel, telegram, logs, logLines } = setup(handler);
    await channel.bot.handleUpdate(
      messageUpdate({ fromId: STRANGER_USER_ID, text: "texto-privado" }),
    );
    expect(telegram.calls).toEqual([]);
    expect(handler).not.toHaveBeenCalled();
    expect(logs()).toContainEqual(
      expect.objectContaining({ level: "warn", msg: "unauthorized_update", fromId: STRANGER_USER_ID }),
    );
    expect(logLines.join("")).not.toContain("texto-privado");
  });

  it.each(["group", "supergroup"] as const)(
    "ignores the allowed user writing in a %s",
    async (chatType) => {
      const { channel, telegram } = setup();
      await channel.bot.handleUpdate(messageUpdate({ chatType, text: "hola" }));
      expect(telegram.calls).toEqual([]);
    },
  );

  it("ignores updates without a sender, such as channel posts", async () => {
    const { channel, telegram } = setup();
    await channel.bot.handleUpdate(messageUpdate({ fromId: null, chatType: "channel", text: "hola" }));
    expect(telegram.calls).toEqual([]);
  });

  it("answers non-text messages from the allowed user with a short notice", async () => {
    const { channel, telegram } = setup();
    await channel.bot.handleUpdate(messageUpdate({ sticker: true }));
    expect(telegram.sent()).toEqual([
      { method: "sendMessage", payload: { chat_id: ALLOWED_USER_ID, text: NON_TEXT_REPLY } },
    ]);
  });

  it("sends nothing when the handler returns null", async () => {
    const { channel, telegram } = setup(async () => null);
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.sent()).toEqual([]);
  });

  it("shows the typing indicator before replying", async () => {
    const { channel, telegram } = setup();
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.calls.map((c) => c.method)).toEqual(["sendChatAction", "sendMessage"]);
    expect(telegram.calls[0]?.payload).toMatchObject({ chat_id: ALLOWED_USER_ID, action: "typing" });
  });

  it("still replies when the typing indicator fails", async () => {
    const telegram = createFakeTelegram((call) =>
      call.method === "sendChatAction"
        ? { ok: false, error_code: 429, description: "Too Many Requests" }
        : { ok: true, result: { message_id: 1, date: 0, chat: { id: ALLOWED_USER_ID, type: "private" } } },
    );
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger: createLogger("error", () => {}),
      botConfig: telegram.botConfig,
    });
    channel.install(async () => "hola");
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.sent()).toHaveLength(1);
  });

  it("splits a reply longer than 4096 characters into several messages", async () => {
    const long = `${"a".repeat(4000)}\n\n${"b".repeat(200)}`;
    const { channel, telegram } = setup(async () => long);
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.sent().map((c) => c.payload.text)).toEqual(["a".repeat(4000), "b".repeat(200)]);
  });

  it("calls onPoll after each successful getUpdates and not after a failed one", async () => {
    const onPoll = vi.fn();
    const { channel } = setup(undefined, onPoll);
    await channel.bot.api.getUpdates();
    expect(onPoll).toHaveBeenCalledTimes(1);

    const failing = createFakeTelegram(() => ({ ok: false, error_code: 502, description: "Bad Gateway" }));
    const failingChannel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger: createLogger("error", () => {}),
      botConfig: failing.botConfig,
      onPoll,
    });
    await expect(failingChannel.bot.api.getUpdates()).rejects.toBeInstanceOf(GrammyError);
    expect(onPoll).toHaveBeenCalledTimes(1);
  });

  it("polls after start and stops cleanly", async () => {
    let polled!: () => void;
    const firstPoll = new Promise<void>((resolve) => (polled = resolve));
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger: createLogger("error", () => {}),
      botConfig: createFakeTelegram().botConfig,
      onPoll: () => polled(),
    });
    const running = channel.start(async (msg) => msg.text);
    await firstPoll;
    await channel.stop();
    await expect(running).resolves.toBeUndefined();
  });
});

describe("TelegramChannel resilience", () => {
  it("keeps polling after a reply fails, and logs the failure without the text", async () => {
    const update = messageUpdate({ text: "texto-privado" });
    let getUpdatesCalls = 0;
    let polledAgain!: () => void;
    const pollAfterFailure = new Promise<void>((resolve) => (polledAgain = resolve));
    const telegram = createFakeTelegram(async (call) => {
      if (call.method === "sendMessage") {
        return { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" };
      }
      if (call.method === "getUpdates") {
        getUpdatesCalls += 1;
        if (getUpdatesCalls === 1) return { ok: true, result: [update] };
        polledAgain();
        await new Promise((resolve) => setTimeout(resolve, 5));
        return { ok: true, result: [] };
      }
      return { ok: true, result: true };
    });
    const lines: string[] = [];
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger: createLogger("debug", (line) => lines.push(line)),
      botConfig: telegram.botConfig,
    });

    const running = channel.start(async (msg) => msg.text);
    await pollAfterFailure;
    await channel.stop();
    await expect(running).resolves.toBeUndefined();

    expect(telegram.sent()).toHaveLength(1);
    expect(lines.map((line) => JSON.parse(line).msg)).toContain("update_failed");
    expect(lines.join("")).not.toContain("texto-privado");
  });

  it("still delivers updates when onPoll throws, and logs a warning", async () => {
    const lines: string[] = [];
    const update = messageUpdate({ text: "hola" });
    const telegram = createFakeTelegram((call) =>
      call.method === "getUpdates" ? { ok: true, result: [update] } : { ok: true, result: true },
    );
    const channel = new TelegramChannel({
      token: TEST_TOKEN,
      allowedUserId: ALLOWED_USER_ID,
      logger: createLogger("debug", (line) => lines.push(line)),
      botConfig: telegram.botConfig,
      onPoll: () => {
        throw new Error("EROFS: read-only file system");
      },
    });
    await expect(channel.bot.api.getUpdates()).resolves.toHaveLength(1);
    expect(lines.map((line) => JSON.parse(line))).toContainEqual(
      expect.objectContaining({ level: "warn", msg: "heartbeat_failed" }),
    );
  });
});

describe("handleBotError", () => {
  it("logs the error name and description without user content", () => {
    const lines: string[] = [];
    const logger = createLogger("debug", (line) => lines.push(line));
    const error = new GrammyError(
      "Call to 'sendMessage' failed!",
      { ok: false, error_code: 403, description: "Forbidden: bot was blocked by the user" },
      "sendMessage",
      { chat_id: ALLOWED_USER_ID, text: "contenido-privado" },
    );
    handleBotError(error, logger);
    const entry = JSON.parse(lines[0] ?? "");
    expect(entry).toMatchObject({ level: "error", msg: "update_failed", error: "GrammyError" });
    expect(entry.detail).toContain("403");
    expect(lines.join("")).not.toContain("contenido-privado");
  });
});

describe("TelegramChannel: forms, files and keyboards", () => {
  it("passes what the Mini App sent as a form attachment, never as text for the model", async () => {
    const received: IncomingMessage[] = [];
    const { channel } = setup(async (msg) => (received.push(msg), null));
    await channel.bot.handleUpdate(messageUpdate({ webAppData: '{"heightCm":170}' }));
    expect(received).toEqual([expect.objectContaining({ text: "", attachment: { kind: "form", data: '{"heightCm":170}' } })]);
  });

  it("downloads a small .txt the user attaches and passes its content", async () => {
    const received: IncomingMessage[] = [];
    const paths: string[] = [];
    const { channel, telegram } = setup(async (msg) => (received.push(msg), null), undefined, {
      respond: (call) =>
        call.method === "getFile"
          ? { ok: true, result: { file_id: "doc-1", file_unique_id: "doc-u", file_path: "documents/file_1.txt" } }
          : { ok: true, result: true },
      downloadFile: async (path) => (paths.push(path), "FORMULARIO DE PERFIL\nAltura: 170"),
    });
    await channel.bot.handleUpdate(messageUpdate({ document: { file_name: "perfil.txt", file_size: 900, mime_type: "text/plain" } }));
    expect(telegram.calls.map((c) => c.method)).toContain("getFile");
    expect(paths).toEqual(["documents/file_1.txt"]);
    expect(received[0]?.attachment).toEqual({ kind: "file", name: "perfil.txt", content: "FORMULARIO DE PERFIL\nAltura: 170" });
  });

  it("refuses other files or big ones before downloading anything", async () => {
    const received: IncomingMessage[] = [];
    const { channel, telegram } = setup(async (msg) => (received.push(msg), null), undefined, {
      downloadFile: async () => {
        throw new Error("no debería descargar");
      },
    });
    await channel.bot.handleUpdate(messageUpdate({ document: { file_name: "foto.pdf", file_size: 900, mime_type: "application/pdf" } }));
    await channel.bot.handleUpdate(messageUpdate({ document: { file_name: "perfil.txt", file_size: 500_000, mime_type: "text/plain" } }));
    expect(received).toEqual([]);
    expect(telegram.calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
    expect(telegram.sent()[0]?.payload.text).toBe(FILE_REFUSED_REPLY);
  });

  it("shows a reply keyboard with a Mini App button and a plain one, and can remove it", async () => {
    let reply: OutgoingMessage = {
      text: "Rellena tu perfil.",
      keyboard: { buttons: [{ text: "📝 Rellenar mi perfil", webAppUrl: "https://example.org/perfil.html" }, { text: "No se abre el formulario" }] },
    };
    const { channel, telegram } = setup(async () => reply);
    await channel.bot.handleUpdate(messageUpdate({ text: "/start" }));
    expect(telegram.sent()[0]?.payload.reply_markup).toMatchObject({
      keyboard: [[{ text: "📝 Rellenar mi perfil", web_app: { url: "https://example.org/perfil.html" } }], [{ text: "No se abre el formulario" }]],
      resize_keyboard: true,
      is_persistent: true,
    });
    reply = { text: "Perfil completo.", keyboard: "remove" };
    await channel.bot.handleUpdate(messageUpdate({ text: "x" }));
    expect(telegram.sent()[1]?.payload.reply_markup).toEqual({ remove_keyboard: true });
  });

  it("sends a document after the text", async () => {
    const { channel, telegram } = setup(async () => ({ text: "Te lo mando.", documents: [{ name: "perfil.txt", content: "FORMULARIO" }] }));
    await channel.bot.handleUpdate(messageUpdate({ text: "No se abre el formulario" }));
    expect(telegram.calls.map((c) => c.method).filter((m) => m === "sendMessage" || m === "sendDocument")).toEqual(["sendMessage", "sendDocument"]);
    const upload = Buffer.from(telegram.calls.find((c) => c.method === "sendDocument")!.raw!).toString("latin1");
    expect(upload).toContain("filename=perfil.txt");
    expect(upload).toContain("FORMULARIO");
  });

  it("sends binary documents, several in one reply and in order, as files with their names", async () => {
    const pdf = (n: number) => new Uint8Array([...Buffer.from(`%PDF-1.3 fichero ${n} `, "latin1"), 0x00, 0xff, 0x80]);
    const { channel, telegram } = setup(async () => ({
      text: "Aquí tienes tus planes.",
      documents: [
        { name: "dieta-v3.pdf", content: pdf(1) },
        { name: "rutina-v2.pdf", content: pdf(2) },
      ],
    }));
    await channel.bot.handleUpdate(messageUpdate({ text: "/pdf" }));
    const uploads = telegram.calls.filter((c) => c.method === "sendDocument");
    expect(telegram.calls.map((c) => c.method).filter((m) => m === "sendMessage" || m === "sendDocument")).toEqual([
      "sendMessage",
      "sendDocument",
      "sendDocument",
    ]);
    const bodies = uploads.map((c) => Buffer.from(c.raw!));
    expect(bodies[0]!.toString("latin1")).toContain("filename=dieta-v3.pdf");
    expect(bodies[1]!.toString("latin1")).toContain("filename=rutina-v2.pdf");
    // The bytes go as they are, not re-encoded as text.
    expect(bodies[0]!.includes(Buffer.from(pdf(1)))).toBe(true);
  });

  describe("photos", () => {
    const sizes = [
      { file_id: "small", width: 320, height: 240, file_size: 20_000 },
      { file_id: "medium", width: 1280, height: 960, file_size: 200_000 },
      { file_id: "large", width: 2560, height: 1920, file_size: 900_000 },
    ];
    const getFile = (call: { method: string; payload: Record<string, unknown> }) =>
      call.method === "getFile"
        ? { ok: true as const, result: { file_id: call.payload.file_id, file_unique_id: "u", file_path: `photos/${String(call.payload.file_id)}.jpg` } }
        : { ok: true as const, result: true };

    it("downloads the largest size a vision model reads whole, in memory, and passes it with its caption", async () => {
      const received: IncomingMessage[] = [];
      const paths: string[] = [];
      const bytes = new Uint8Array([0xff, 0xd8, 0xff]);
      const { channel } = setup(async (msg) => (received.push(msg), null), undefined, {
        respond: getFile,
        downloadBinary: async (path) => (paths.push(path), bytes),
      });
      await channel.bot.handleUpdate(messageUpdate({ photoSizes: sizes, caption: "comida de hoy" }));
      expect(paths).toEqual(["photos/medium.jpg"]);
      expect(received[0]).toMatchObject({ text: "comida de hoy", image: { data: bytes, mediaType: "image/jpeg" } });
    });

    it("takes the smallest size when all are big, and passes an empty text without a caption", async () => {
      const received: IncomingMessage[] = [];
      const { channel } = setup(async (msg) => (received.push(msg), null), undefined, {
        respond: getFile,
        downloadBinary: async () => new Uint8Array([1]),
      });
      await channel.bot.handleUpdate(messageUpdate({ photoSizes: [sizes[2]!] }));
      expect(received[0]).toMatchObject({ text: "" });
    });

    it("says so when the photo cannot be downloaded, without calling the handler", async () => {
      const received: IncomingMessage[] = [];
      const { channel, telegram } = setup(async (msg) => (received.push(msg), null), undefined, {
        respond: getFile,
        downloadBinary: async () => {
          throw new Error("network");
        },
      });
      await channel.bot.handleUpdate(messageUpdate({ photoSizes: sizes }));
      expect(received).toEqual([]);
      expect(telegram.sent().map((c) => c.payload.text)).toEqual([PHOTO_DOWNLOAD_FAILED_REPLY]);
    });
  });

  describe("audio", () => {
    const bytes = new Uint8Array([0x4f, 0x67, 0x67, 0x53]);
    const respond = (call: { method: string; payload: Record<string, unknown> }) =>
      call.method === "getFile"
        ? { ok: true as const, result: { file_id: call.payload.file_id, file_unique_id: "u", file_path: `voice/${String(call.payload.file_id)}` } }
        : { ok: true as const, result: true };

    it("downloads a voice note or an audio file in memory and passes it with its caption", async () => {
      const received: IncomingMessage[] = [];
      const paths: string[] = [];
      const { channel } = setup(async (msg) => (received.push(msg), null), undefined, {
        respond,
        downloadBinary: async (path) => (paths.push(path), bytes),
      });
      await channel.bot.handleUpdate(messageUpdate({ voice: { file_id: "v", duration: 12, file_size: 30_000 } }));
      await channel.bot.handleUpdate(messageUpdate({ audio: { file_id: "a", duration: 300 }, caption: "ayer" }));
      expect(paths).toEqual(["voice/v", "voice/a"]);
      expect(received).toEqual([
        expect.objectContaining({ text: "", audio: { data: bytes } }),
        expect.objectContaining({ text: "ayer", audio: { data: bytes } }),
      ]);
    });

    it("refuses a long or heavy one before downloading it", async () => {
      const handler = vi.fn<MessageHandler>(async () => null);
      const { channel, telegram } = setup(handler, undefined, { respond });
      await channel.bot.handleUpdate(messageUpdate({ voice: { file_id: "v", duration: 301 } }));
      await channel.bot.handleUpdate(messageUpdate({ audio: { file_id: "a", duration: 60, file_size: 11_000_000 } }));
      expect(telegram.calls.map((c) => c.method)).toEqual(["sendMessage", "sendMessage"]);
      expect(telegram.sent()[0]?.payload.text).toBe(AUDIO_REFUSED_REPLY);
      expect(handler).not.toHaveBeenCalled();
    });

    it("says so when it cannot be downloaded", async () => {
      const handler = vi.fn<MessageHandler>(async () => null);
      const { channel, telegram } = setup(handler, undefined, {
        respond,
        downloadBinary: async () => {
          throw new Error("network");
        },
      });
      await channel.bot.handleUpdate(messageUpdate({ voice: { file_id: "v", duration: 5 } }));
      expect(telegram.sent().map((c) => c.payload.text)).toEqual([AUDIO_DOWNLOAD_FAILED_REPLY]);
      expect(handler).not.toHaveBeenCalled();
    });
  });
});

describe("send", () => {
  it("does not land between the parts of another message, and gives up on Telegram after a while", async () => {
    const signals: unknown[] = [];
    const telegram = createFakeTelegram(async (call) => {
      await new Promise((resolve) => setTimeout(resolve, 120));
      return { ok: true, result: { message_id: 1, date: 0, chat: { id: 1, type: "private" }, text: call.payload.text } };
    });
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: createLogger("error", () => {}), botConfig: telegram.botConfig });
    channel.bot.api.config.use((prev, method, payload, signal) => (signals.push(signal), prev(method, payload, signal)));
    channel.install(async () => `${"a".repeat(4000)}\n${"b".repeat(4000)}`);
    const reply = channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    await vi.waitFor(() => expect(telegram.sent().length).toBeGreaterThan(0));
    await Promise.all([reply, channel.send(ALLOWED_USER_ID, { text: "Aviso" })]);
    expect(telegram.sent().map((c) => String(c.payload.text)[0])).toEqual(["a", "b", "A"]);
    expect(signals.at(-1)).toBeInstanceOf(AbortSignal);
  });

  it("writes to a chat without a message to answer, splitting a long text", async () => {
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: createLogger("error", () => {}), botConfig: telegram.botConfig });
    await channel.send(ALLOWED_USER_ID, { text: "Hora de comer" });
    await channel.send(ALLOWED_USER_ID, { text: `${"a".repeat(4000)}\n${"b".repeat(4000)}` });
    expect(telegram.sent().map((c) => c.payload.chat_id)).toEqual([ALLOWED_USER_ID, ALLOWED_USER_ID, ALLOWED_USER_ID]);
    expect(telegram.sent()[0]?.payload.text).toBe("Hora de comer");
  });
});

describe("TelegramChannel: what has been delivered", () => {
  it("tells it once the text is out, and before the documents", async () => {
    const telegram = createFakeTelegram();
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: createLogger("error", () => {}), botConfig: telegram.botConfig });
    let before: string[] = [];
    await channel.send(ALLOWED_USER_ID, {
      text: "¿La activo?",
      documents: [{ name: "a.txt", content: "a" }],
      onDelivered: () => (before = telegram.calls.map((c) => c.method)),
    });
    expect(before).toEqual(["sendMessage"]);
  });

  it("does not tell it when the message could not be sent", async () => {
    const telegram = createFakeTelegram(() => ({ ok: false, error_code: 403, description: "Forbidden" }));
    const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: createLogger("error", () => {}), botConfig: telegram.botConfig });
    const onDelivered = vi.fn();
    await expect(channel.send(ALLOWED_USER_ID, { text: "¿La activo?", onDelivered })).rejects.toThrow();
    expect(onDelivered).not.toHaveBeenCalled();
  });
});

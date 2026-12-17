import { GrammyError } from "grammy";
import { describe, expect, it, vi } from "vitest";
import type { IncomingMessage, MessageHandler } from "../../src/channels/channel.ts";
import { handleBotError, NON_TEXT_REPLY, TelegramChannel } from "../../src/channels/telegram.ts";
import { createLogger } from "../../src/logger.ts";
import {
  ALLOWED_USER_ID,
  createFakeTelegram,
  messageUpdate,
  STRANGER_USER_ID,
  TEST_TOKEN,
} from "../helpers/fake-telegram.ts";

function setup(handler: MessageHandler = async (msg) => msg.text, onPoll?: () => void) {
  const telegram = createFakeTelegram();
  const logLines: string[] = [];
  const logger = createLogger("debug", (line) => logLines.push(line));
  const channel = new TelegramChannel({
    token: TEST_TOKEN,
    allowedUserId: ALLOWED_USER_ID,
    logger,
    botConfig: telegram.botConfig,
    ...(onPoll ? { onPoll } : {}),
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
    await channel.bot.handleUpdate(messageUpdate({ photo: true }));
    expect(telegram.sent()).toEqual([
      { method: "sendMessage", payload: { chat_id: ALLOWED_USER_ID, text: NON_TEXT_REPLY } },
    ]);
  });

  it("sends nothing when the handler returns null", async () => {
    const { channel, telegram } = setup(async () => null);
    await channel.bot.handleUpdate(messageUpdate({ text: "hola" }));
    expect(telegram.calls).toEqual([]);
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

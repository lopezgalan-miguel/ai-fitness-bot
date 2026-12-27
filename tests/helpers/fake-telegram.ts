import type { BotConfig, Context } from "grammy";
import type { Update } from "grammy/types";

/** Fictitious identities used across the tests. */
export const ALLOWED_USER_ID = 111111111;
export const STRANGER_USER_ID = 222222222;
export const TEST_TOKEN = "test-token";

/** `raw`: the multipart body of an upload (sendDocument), to check the file that went out. */
export type ApiCall = { method: string; payload: Record<string, unknown>; raw?: Uint8Array };

type FakeResponse = { ok: true; result: unknown } | { ok: false; error_code: number; description: string };

/**
 * Stands in for the Telegram Bot API at the `fetch` level, so every grammY
 * transformer runs as in production and no request leaves the process.
 */
export function createFakeTelegram(
  respond: (call: ApiCall) => FakeResponse | Promise<FakeResponse> = defaultResponse,
) {
  const calls: ApiCall[] = [];
  const fakeFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const method = url.split("/").pop() ?? "";
    // Uploads (sendDocument) go as multipart: the method and the raw body are recorded for them.
    const body = typeof init?.body === "string" ? init.body : "{}";
    const call: ApiCall = { method, payload: JSON.parse(body) as Record<string, unknown> };
    if (init?.body != null && typeof init.body !== "string") {
      call.raw = new Uint8Array(await new Response(init.body as ConstructorParameters<typeof Response>[0]).arrayBuffer());
    }
    calls.push(call);
    return new Response(JSON.stringify(await respond(call)), {
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  const botConfig: BotConfig<Context> = {
    // Only the fields grammY reads are meaningful; the rest of BotFullInfo is irrelevant here.
    botInfo: {
      id: 999999999,
      is_bot: true,
      first_name: "Test bot",
      username: "test_bot",
    } as unknown as NonNullable<BotConfig<Context>["botInfo"]>,
    client: { fetch: fakeFetch },
  };

  return { calls, botConfig, sent: () => calls.filter((c) => c.method === "sendMessage") };
}

function defaultResponse(call: ApiCall): FakeResponse {
  if (call.method === "sendMessage") {
    return {
      ok: true,
      result: { message_id: 1, date: 0, chat: { id: call.payload.chat_id, type: "private" }, text: call.payload.text },
    };
  }
  if (call.method === "getUpdates") return { ok: true, result: [] };
  return { ok: true, result: true };
}

let nextUpdateId = 1;

type MessageOptions = {
  fromId?: number | null;
  chatType?: "private" | "group" | "supergroup" | "channel";
  text?: string;
  photo?: boolean;
  /** A photo as Telegram sends it: the same picture in several sizes, smallest first. */
  photoSizes?: { file_id: string; width: number; height: number; file_size?: number }[];
  caption?: string;
  voice?: { file_id: string; duration: number; file_size?: number };
  audio?: { file_id: string; duration: number; file_size?: number };
  sticker?: boolean;
  /** What a Mini App opened from a keyboard button sent with `sendData`. */
  webAppData?: string;
  document?: { file_name?: string; file_size?: number; mime_type?: string };
};

export function messageUpdate({
  fromId = ALLOWED_USER_ID,
  chatType = "private",
  text,
  photo = false,
  photoSizes,
  caption,
  voice,
  audio,
  sticker = false,
  webAppData,
  document,
}: MessageOptions): Update {
  const chatId = chatType === "private" ? (fromId ?? 1) : -100123;
  const message: Record<string, unknown> = {
    message_id: nextUpdateId,
    date: 1_768_473_000,
    chat:
      chatType === "private"
        ? { id: chatId, type: "private", first_name: "Usuario" }
        : { id: chatId, type: chatType, title: "Grupo" },
  };
  if (fromId !== null) message.from = { id: fromId, is_bot: false, first_name: "Usuario" };
  if (text !== undefined) message.text = text;
  if (photo) message.photo = [{ file_id: "f", file_unique_id: "u", width: 1, height: 1 }];
  if (photoSizes !== undefined) message.photo = photoSizes.map((size, i) => ({ file_unique_id: `u${i}`, ...size }));
  if (caption !== undefined) message.caption = caption;
  if (voice !== undefined) message.voice = { file_unique_id: "vu", mime_type: "audio/ogg", ...voice };
  if (audio !== undefined) message.audio = { file_unique_id: "au", mime_type: "audio/mpeg", ...audio };
  if (sticker) message.sticker = { file_id: "s", file_unique_id: "su", type: "regular", width: 512, height: 512, is_animated: false, is_video: false };
  if (webAppData !== undefined) message.web_app_data = { data: webAppData, button_text: "📝 Rellenar mi perfil" };
  if (document !== undefined) message.document = { file_id: "doc-1", file_unique_id: "doc-u", ...document };
  const key = chatType === "channel" ? "channel_post" : "message";
  return { update_id: nextUpdateId++, [key]: message } as unknown as Update;
}

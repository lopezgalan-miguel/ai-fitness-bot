import type { MessageHandler } from "./channels/channel.ts";

/** Phase 0 handler: replies with the same text. Replaced by the agent in phase 1. */
export const echoHandler: MessageHandler = async (msg) => msg.text;

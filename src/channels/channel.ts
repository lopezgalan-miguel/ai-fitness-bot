/** A message from the user, already free of any channel-specific detail. */
export type IncomingMessage = {
  userId: number;
  chatId: number;
  text: string;
  receivedAt: Date;
};

/** Returns the reply text, or `null` to send nothing. */
export type MessageHandler = (msg: IncomingMessage) => Promise<string | null>;

export interface Channel {
  /** Starts receiving messages; resolves once the channel has stopped. */
  start(handler: MessageHandler): Promise<void>;
  stop(): Promise<void>;
}

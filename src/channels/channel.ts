/** Data the user sent with a form or a file. Code reads it; it never goes to the model as is. */
export type Attachment = { kind: "form"; data: string } | { kind: "file"; name: string; content: string };

/** A message from the user, already free of any channel-specific detail. */
export type IncomingMessage = {
  userId: number;
  chatId: number;
  text: string;
  receivedAt: Date;
  attachment?: Attachment;
};

/** A button under the text field; with `webAppUrl` it opens a form inside the messaging app. */
export type KeyboardButton = { text: string; webAppUrl?: string };

/** A file sent with a reply: text (the profile form, .txt) or binary (a PDF). */
export type OutgoingDocument = { name: string; content: string | Uint8Array };

/** A reply with more than text: buttons under the text field (or removing them) and documents, sent after the text in order. */
export type OutgoingMessage = {
  text: string;
  keyboard?: { buttons: KeyboardButton[] } | "remove";
  documents?: OutgoingDocument[];
};

/** Returns the reply, or `null` to send nothing. */
export type MessageHandler = (msg: IncomingMessage) => Promise<OutgoingMessage | string | null>;

export const asOutgoing = (reply: OutgoingMessage | string): OutgoingMessage =>
  typeof reply === "string" ? { text: reply } : reply;

export interface Channel {
  /** Starts receiving messages; resolves once the channel has stopped. */
  start(handler: MessageHandler): Promise<void>;
  stop(): Promise<void>;
}

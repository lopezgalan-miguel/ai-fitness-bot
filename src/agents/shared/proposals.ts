import { z } from "zod";
import type { Chat } from "../../storage/repos/message-repo.ts";
import type { Proposal, ProposalsRepo } from "../../storage/repos/proposals-repo.ts";

const NOT_SEEN =
  "El usuario todavía no había visto esta propuesta cuando escribió su último mensaje: enséñasela ahora y espera a que la confirme en el siguiente.";

const WHERE: Record<Chat, string> = {
  manager: "en el chat principal",
  dietitian: "en el chat de la nutricionista",
  trainer: "en el chat del entrenador",
};

const elsewhere = (chat: Chat) =>
  `Esta propuesta se le enseñó ${WHERE[chat]}, no aquí. Dile cuál es y pregúntale si la confirma. Solo si en su último ` +
  "mensaje la ha nombrado con claridad, no con un «sí» suelto, repite la llamada con named: true.";

/** Telegram dates the messages in whole seconds. */
const seconds = (date: Date | string) => Math.floor(new Date(date).getTime() / 1000);

/**
 * What a yes of the user can confirm: only a proposal that had already reached them when they wrote it, and
 * shown in that chat unless they name it. One for the whole team, because the turns go one at a time.
 *
 * A rejected proposal is shown again in the reply, so the next yes confirms it: also one whose message
 * never arrived.
 */
export function createProposalTracker({ repo, now }: { repo: ProposalsRepo; now: () => Date }) {
  let chat: Chat = "manager";
  let receivedAt = new Date(0);
  let since = new Date(0);
  let again: Proposal[] = [];
  let failed = false;

  return {
    begin(inChat: Chat, messageReceivedAt: Date): void {
      chat = inChat;
      receivedAt = messageReceivedAt;
      since = now();
      again = [];
      failed = false;
    },
    /** null if the user's message can confirm it; otherwise what to tell the model. */
    check(proposal: Proposal, named = false): string | null {
      const shown = repo.shown(proposal.kind, proposal.id);
      const seen = shown !== null && shown.changedAt === proposal.changedAt && seconds(receivedAt) >= seconds(shown.shownAt);
      if (seen && (shown.chat === chat || named)) return null;
      again.push(proposal);
      return seen ? elsewhere(shown.chat) : NOT_SEEN;
    },
    /** The turn failed: the reply says so and shows no proposal. */
    failed(): void {
      failed = true;
    },
    /** At the end of the turn: what to do once its reply has been delivered, if it shows any proposal. */
    seal(): (() => void) | undefined {
      const proposals = failed ? [] : [...again, ...repo.changedSince(since)];
      const shownIn = chat;
      return proposals.length === 0 ? undefined : () => repo.markShown(proposals, shownIn, now());
    },
  };
}
export type ProposalTracker = ReturnType<typeof createProposalTracker>;
/** What the tools that confirm something need. Only the unit tests of the tools go without it. */
export type ProposalCheck = Pick<ProposalTracker, "check">;

export const named = z
  .boolean()
  .optional()
  .describe("true solo si se propuso en otro chat y el usuario la nombra con claridad en su último mensaje");

import { tool } from "ai";
import { z } from "zod";
import type { Chat } from "../../storage/repos/message-repo.ts";
import type { Proposal, ProposalKind, ProposalRef, ProposalsRepo } from "../../storage/repos/proposals-repo.ts";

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
    /** The reply of this turn shows these again: the next yes in this chat confirms them. false if none is pending. */
    show(refs: ProposalRef[]): boolean {
      const pending = repo.pending(refs);
      again.push(...pending);
      return pending.length > 0;
    },
    /** A message of the bot's own, already delivered, showed these. */
    delivered(inChat: Chat, refs: ProposalRef[]): void {
      repo.markShown(repo.pending(refs), inChat, now());
    },
    /** The reply shows no proposal: the turn failed, or ended without a text of its own. */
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
export type ProposalCheck = Pick<ProposalTracker, "check" | "show" | "failed">;

const KIND_ES: Record<ProposalKind, string> = {
  plan: "un borrador de plan",
  meal: "una comida",
  meal_deletion: "borrar una comida",
  injury: "las restricciones de una lesión",
  goal: "un objetivo",
};
/** What can be confirmed in every chat. A goal, only in the main one. */
const TEAM_KINDS: ProposalKind[] = ["plan", "meal", "meal_deletion", "injury"];
export const MANAGER_KINDS: ProposalKind[] = [...TEAM_KINDS, "goal"];

/** Code cannot tell which proposals a text shows: those made in the turn count, and the rest the agent says. */
export const showProposalTool = (proposals: ProposalCheck | undefined, kinds: ProposalKind[] = TEAM_KINDS) =>
  tool({
    description:
      "Indica que en esta respuesta vuelves a enseñar al usuario algo que ya estaba pendiente de confirmar de antes o de otro chat " +
      `(${kinds.map((kind) => KIND_ES[kind]).join(", ")}) y le preguntas si lo confirma. Llámala ` +
      "antes de escribir la respuesta: sin ella, su «sí» no valdría. Lo que se propone en este mismo turno no la necesita. No confirma nada.",
    inputSchema: z.object({
      kind: z.enum(kinds).describe(kinds.map((kind) => `${kind}: ${KIND_ES[kind]}`).join("; ")),
      id: z.number().describe("Id de lo que se enseña"),
    }),
    execute: async (ref) =>
      (proposals?.show([ref]) ?? true) ? { ok: true as const } : { ok: false as const, error: "No hay nada pendiente de confirmar con ese id." },
  });

export const named = z
  .boolean()
  .optional()
  .describe("true solo si se propuso en otro chat y el usuario la nombra con claridad en su último mensaje");

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { missingProfileFields, type Profile } from "../../domain/profile.ts";
import type { StoredMessage } from "../../storage/repos/message-repo.ts";

/**
 * What an agent knows before each turn:
 * - `persona`: tone and rules shared by every agent (knowledge/persona.md, edited by the author);
 * - `prompt`: the agent's technical instructions (its prompt.md, versioned with the code);
 * - `criteria`: the author's criteria for its area, optional because the real files stay out of git.
 */
export type AgentKnowledge = {
  persona: string;
  /** The agent's role in the author's words: the manager's voice (manager.md), a specialist's role (dietista.md, …). */
  role?: string | null;
  prompt: string;
  criteria: string | null;
};

export type KnowledgeSource = {
  knowledgeDir: string;
  promptPath: string;
  roleFile?: string;
  criteriaFile?: string;
};

function readRequired(path: string): string {
  if (!existsSync(path)) throw new Error(`No se encuentra ${path}`);
  return readFileSync(path, "utf8").trim();
}

export function loadAgentKnowledge({ knowledgeDir, promptPath, roleFile, criteriaFile }: KnowledgeSource): AgentKnowledge {
  const criteriaPath = criteriaFile === undefined ? null : join(knowledgeDir, criteriaFile);
  return {
    persona: readRequired(join(knowledgeDir, "persona.md")),
    role: roleFile === undefined ? null : readRequired(join(knowledgeDir, roleFile)),
    prompt: readRequired(promptPath),
    criteria: criteriaPath !== null && existsSync(criteriaPath) ? readFileSync(criteriaPath, "utf8").trim() : null,
  };
}

export type Section = { title: string; body: string };

/** Profile section shared by every agent: the data, or what is still missing. */
export function profileSection(profile: Profile | null): Section {
  const missing = missingProfileFields(profile);
  const body =
    profile === null
      ? `Sin perfil: el alta inicial está pendiente. Faltan: ${missing.join(", ")}.`
      : [
          "```json",
          JSON.stringify(profile, null, 2),
          "```",
          missing.length > 0 ? `Faltan: ${missing.join(", ")}.` : "Perfil completo.",
        ].join("\n");
  return { title: "Perfil del usuario", body };
}

export type InstructionsInput = {
  knowledge: AgentKnowledge;
  /** Agent-specific context, in the order the spec fixes (profile and plan, then summary). */
  sections: Section[];
  now: Date;
  timezone: string;
};

const render = ({ title, body }: Section) => `## ${title}\n\n${body}`;

/** System instructions: persona and criteria first, then the agent's sections, then the local date. */
export function buildInstructions({ knowledge, sections, now, timezone }: InstructionsInput): string {
  const localNow = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);
  return [
    knowledge.persona,
    ...(knowledge.role ? [knowledge.role] : []),
    knowledge.prompt,
    ...(knowledge.criteria === null ? [] : [render({ title: "Criterios del autor", body: knowledge.criteria })]),
    ...sections.map(render),
    render({ title: "Fecha y hora", body: `${localNow} (${timezone}).` }),
  ].join("\n\n");
}

/**
 * The reasoning of earlier turns is dropped: providers sign it against the system prompt of its own
 * turn (Anthropic rejects it once the prompt changes, and ours carries the time and the profile),
 * and the model does not need it. Within a turn the tool loop keeps it in memory.
 */
function withoutReasoning(message: ModelMessage): ModelMessage | null {
  if (message.role !== "assistant" || typeof message.content === "string") return message;
  const content = message.content.filter((part) => part.type !== "reasoning");
  return content.length === 0 ? null : { ...message, content };
}

export function buildMessages(history: StoredMessage[], incoming: string): ModelMessage[] {
  const past = history.map((m) => withoutReasoning(m.message)).filter((m): m is ModelMessage => m !== null);
  return [...past, { role: "user", content: incoming }];
}

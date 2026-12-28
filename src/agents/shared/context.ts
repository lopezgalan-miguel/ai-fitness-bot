import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelMessage } from "ai";
import { missingProfileFields, type Profile } from "../../domain/profile.ts";
import type { StoredMessage } from "../../storage/repos/message-repo.ts";

/**
 * What an agent knows before each turn:
 * - `persona`: tone and rules shared by every agent (knowledge/persona.md, edited by the author);
 * - `prompt`: the agent's technical instructions (its prompt.md, versioned with the code);
 * - `criteria`: the professional criteria of its area (knowledge/criterios-*.md), which the specialist adapts to the user;
 *   the manager has none.
 */
export type AgentKnowledge = {
  persona: string;
  /** The agent's role in plain words: the manager's voice (manager.md), a specialist's role (dietista.md, …). */
  role?: string | null;
  prompt: string;
  criteria: string | null;
};

export type KnowledgeSource = {
  knowledgeDir: string;
  promptPath: string;
  roleFile?: string;
  criteriaFile?: string;
  /** The voice in its own chat, after the role. */
  voiceFile?: string;
  /** What changes with who it is talking to, after the prompt: the user in a chat, or another agent. */
  modePaths?: string[];
};

/** Who a specialist talks to: the manager, the user in its own chat, or a colleague that consults it. */
export type SpecialistMode = "request" | "chat" | "consult";
/** The prompts of each mode, from the specialist's folder. */
export const MODE_PROMPTS: Record<SpecialistMode, string[]> = {
  request: ["./request.md"],
  chat: ["../shared/chat.md", "./chat.md"],
  consult: ["../shared/consult.md"],
};

function readRequired(path: string): string {
  if (!existsSync(path)) throw new Error(`No se encuentra ${path}`);
  return readFileSync(path, "utf8").trim();
}

export function loadAgentKnowledge({ knowledgeDir, promptPath, roleFile, criteriaFile, voiceFile, modePaths = [] }: KnowledgeSource): AgentKnowledge {
  const criteriaPath = criteriaFile === undefined ? null : join(knowledgeDir, criteriaFile);
  return {
    persona: readRequired(join(knowledgeDir, "persona.md")),
    role: roleFile === undefined ? null : [roleFile, ...(voiceFile === undefined ? [] : [voiceFile])].map((file) => readRequired(join(knowledgeDir, file))).join("\n\n"),
    prompt: [promptPath, ...modePaths].map(readRequired).join("\n\n"),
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

/**
 * System instructions in two parts. `stable` (persona, role, prompt and criteria) is the same on
 * every turn, so the provider can cache it; `dynamic` (the agent's sections and the local date)
 * goes after it, because a change there would invalidate everything that follows.
 */
export type Instructions = { stable: string; dynamic: string };

export function buildInstructions({ knowledge, sections, now, timezone }: InstructionsInput): Instructions {
  const localNow = new Intl.DateTimeFormat("es-ES", {
    timeZone: timezone,
    dateStyle: "full",
    timeStyle: "short",
  }).format(now);
  const stable = [
    knowledge.persona,
    ...(knowledge.role ? [knowledge.role] : []),
    knowledge.prompt,
    ...(knowledge.criteria === null ? [] : [render({ title: "Criterios profesionales", body: knowledge.criteria })]),
  ];
  const dynamic = [...sections.map(render), render({ title: "Fecha y hora", body: `${localNow} (${timezone}).` })];
  return { stable: stable.join("\n\n"), dynamic: dynamic.join("\n\n") };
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

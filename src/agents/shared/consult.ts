import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { Logger } from "../../logger.ts";
import { askSpecialist } from "../manager/tools/specialists.ts";
import type { WebSources } from "./web-search.ts";

/** What the consulted specialist gives back. Its text goes to the colleague, never straight to the user. */
export type ConsultAnswer = { reply: string; webSources?: WebSources };
/** A specialist that only reads: see `readOnly` in its definition. */
export type Consultant = { ask(request: string): Promise<ConsultAnswer> };

/** Of an agent's tools, those in the list: one added later cannot write in a consultation by oversight. */
export const onlyTools = (tools: ToolSet, names: readonly string[]): ToolSet =>
  Object.fromEntries(Object.entries(tools).filter(([name]) => names.includes(name)));

const NAMES = { dietitian: "la nutricionista", trainer: "el entrenador" } as const;

/** One consultation per message of the user, failed ones included. Build it once per turn. */
export function consultTool(deps: { logger: Logger }, who: keyof typeof NAMES, consultant: Consultant) {
  let used = false;
  const name = `consult_${who}`;
  return tool({
    description:
      `Consulta a ${NAMES[who]} una duda de su área que no puedes contestar con tu contexto. Solo lee: no guarda, no registra ni cambia ` +
      "nada. Una sola consulta por mensaje. No ve la conversación: escribe una pregunta completa, con lo que el usuario quiere saber y " +
      "los datos tuyos que necesite (qué entrena y qué día, qué ha comido).",
    inputSchema: z.object({ question: z.string().describe(`Pregunta completa para ${NAMES[who]}`) }),
    execute: async ({ question }) => {
      if (used) {
        deps.logger.info("tool_called", { tool: name, ok: false, reason: "limit" });
        return { ok: false as const, error: "Ya has hecho la consulta de este mensaje: responde con lo que tengas y di lo que falte." };
      }
      return askSpecialist<ConsultAnswer>(deps, {
        tool: name,
        name: NAMES[who],
        request: question,
        ask: async (request) => {
          used = true;
          const { reply, webSources } = await consultant.ask(request);
          return { reply, ...(webSources === undefined ? {} : { webSources }) };
        },
      });
    },
  });
}

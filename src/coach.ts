import type { Agent } from "./agents/manager/agent.ts";
import { userFacingError } from "./agents/shared/errors.ts";
import { formatReply } from "./agents/shared/speakers.ts";
import type { MessageHandler } from "./channels/channel.ts";
import type { Logger } from "./logger.ts";
import { SerialQueue } from "./queue.ts";
import type { SettingsRepo } from "./storage/repos/settings-repo.ts";

/** Short version of the README notice, shown the first time /start runs on an installation. */
export const START_DISCLAIMER =
  "Aviso: soy un proyecto personal configurado por y para mi autor, dietista y entrenador. " +
  "No soy un producto sanitario ni sustituyo a un profesional, y mis estimaciones de calorías " +
  "y macros son aproximadas. Consulta a un profesional antes de cambiar tu dieta o tu " +
  "entrenamiento, sobre todo si tienes una patología, tomas medicación, estás embarazada o eres " +
  "menor de edad.";

const DISCLAIMER_SETTING = "disclaimer_shown";
const START_COMMAND = /^\/start(@\w+)?(\s|$)/;

export type CoachDeps = { agent: Agent; settings: SettingsRepo; logger: Logger };

/** The channel's message handler: one turn at a time, notice on the first /start, short error replies. */
export function createCoachHandler({ agent, settings, logger }: CoachDeps): MessageHandler {
  const queue = new SerialQueue();

  return (msg) =>
    queue.run(async () => {
      let prefix = "";
      if (START_COMMAND.test(msg.text.trim()) && settings.get(DISCLAIMER_SETTING) === null) {
        settings.set(DISCLAIMER_SETTING, new Date().toISOString());
        prefix = `${START_DISCLAIMER}\n\n`;
      }
      try {
        const reply = await agent.runTurn(msg.text);
        return prefix + formatReply(reply.speaker, reply.text);
      } catch (error) {
        logger.error("turn_failed", {
          error: error instanceof Error ? error.name : typeof error,
          statusCode: (error as { statusCode?: number }).statusCode,
        });
        return prefix + userFacingError(error);
      }
    });
}

import type { Agent } from "./agents/manager/agent.ts";
import { userFacingError } from "./agents/shared/errors.ts";
import { formatReply } from "./agents/shared/speakers.ts";
import type { IncomingMessage, MessageHandler, OutgoingMessage } from "./channels/channel.ts";
import {
  isProfileTemplate,
  parseProfileFormData,
  parseProfileTemplate,
  renderProfileTemplate,
  type FormResult,
} from "./domain/profile-form.ts";
import { mergeProfile, missingProfileFields } from "./domain/profile.ts";
import type { Logger } from "./logger.ts";
import { SerialQueue } from "./queue.ts";
import type { ProfileRepo } from "./storage/repos/profile-repo.ts";
import type { SettingsRepo } from "./storage/repos/settings-repo.ts";

/** Short version of the README notice, shown with the first message on an installation. */
export const START_DISCLAIMER =
  "Aviso: soy un proyecto personal configurado por y para mi autor, dietista y entrenador. " +
  "No soy un producto sanitario ni sustituyo a un profesional, y mis estimaciones de calorías " +
  "y macros son aproximadas. Consulta a un profesional antes de cambiar tu dieta o tu " +
  "entrenamiento, sobre todo si tienes una patología, tomas medicación, estás embarazada o eres " +
  "menor de edad.";

export const FORM_BUTTON = "📝 Rellenar mi perfil";
export const FILE_BUTTON = "No se abre el formulario";
const FILE_ONLY_BUTTON = "📄 Recibir el formulario";
/** What the manager reads, as the user's message, once the form is saved: one turn to move on. */
export const FORM_RECEIVED = "[He enviado el formulario del perfil y ya está guardado.]";

const DISCLAIMER_SETTING = "disclaimer_shown";
const KEYBOARD_SETTING = "profile_keyboard_shown";
const START_COMMAND = /^\/start(@\w+)?(\s|$)/;

export type CoachDeps = {
  agent: Agent;
  settings: SettingsRepo;
  profiles: ProfileRepo;
  /** HTTPS page of the profile form (Telegram Mini App); without it only the .txt is offered. */
  formUrl: string | null;
  logger: Logger;
};

/**
 * The channel's message handler: one turn at a time, notice on the first /start, short error
 * replies. The profile form is handled by code: the model only takes the turn after it is saved.
 */
export function createCoachHandler({ agent, settings, profiles, formUrl, logger }: CoachDeps): MessageHandler {
  const queue = new SerialQueue();
  const profileComplete = () => missingProfileFields(profiles.get()).length === 0;

  const formKeyboard = (): OutgoingMessage["keyboard"] => {
    settings.set(KEYBOARD_SETTING, new Date().toISOString());
    return {
      buttons: formUrl === null ? [{ text: FILE_ONLY_BUTTON }] : [{ text: FORM_BUTTON, webAppUrl: formUrl }, { text: FILE_BUTTON }],
    };
  };
  /** Removes the buttons once the profile is complete, if they were shown. */
  const keyboardAfterTurn = (force: boolean): Pick<OutgoingMessage, "keyboard"> => {
    if (!profileComplete() || (!force && settings.get(KEYBOARD_SETTING) === null)) return {};
    settings.delete(KEYBOARD_SETTING);
    return { keyboard: "remove" };
  };

  async function managerTurn(text: string, prefix: string, force = false, onError?: string): Promise<OutgoingMessage> {
    try {
      const reply = await agent.runTurn(text);
      return { text: prefix + formatReply(reply.speaker, reply.text), ...keyboardAfterTurn(force) };
    } catch (error) {
      logger.error("turn_failed", {
        error: error instanceof Error ? error.name : typeof error,
        statusCode: (error as { statusCode?: number }).statusCode,
      });
      if (onError !== undefined) return { text: prefix + onError, ...keyboardAfterTurn(force) };
      return { text: prefix + userFacingError(error) };
    }
  }

  function readForm(msg: IncomingMessage): { source: string; result: FormResult } | "not_a_form" | null {
    const { attachment } = msg;
    if (attachment?.kind === "form") return { source: "form", result: parseProfileFormData(attachment.data) };
    if (attachment?.kind === "file") {
      return isProfileTemplate(attachment.content)
        ? { source: "file", result: parseProfileTemplate(attachment.content, profiles.get() ?? {}) }
        : "not_a_form";
    }
    if (isProfileTemplate(msg.text)) return { source: "text", result: parseProfileTemplate(msg.text, profiles.get() ?? {}) };
    return null;
  }

  async function saveForm(source: string, { patch, errors }: FormResult): Promise<OutgoingMessage> {
    const fields = Object.keys(patch);
    logger.info("profile_form_received", { source, fields, errors: errors.length });
    const problems = errors.length === 0 ? "" : `No he podido leer:\n${errors.map((e) => `- ${e}`).join("\n")}\n\n`;
    if (fields.length === 0) {
      return { text: errors.length === 0 ? "El formulario no trae cambios: tu perfil sigue igual." : problems.trimEnd() };
    }
    profiles.save(mergeProfile(profiles.get(), patch));
    // If the summary fails, the user must still know the form arrived, or they send it again.
    const saved =
      "He guardado tu perfil. No he podido preparar el resumen ahora mismo; no hace falta que lo reenvíes: " +
      "escríbeme en un rato y seguimos.";
    return managerTurn(FORM_RECEIVED, problems, true, saved);
  }

  return (msg) =>
    queue.run(async () => {
      const form = readForm(msg);
      if (form === "not_a_form") return { text: "Ese archivo no es el formulario del perfil." };
      if (form !== null) return saveForm(form.source, form.result);

      const text = msg.text.trim();
      // FORM_BUTTON arrives as text from a client without Mini Apps: the .txt is the way out.
      if (text === FILE_BUTTON || text === FILE_ONLY_BUTTON || text === FORM_BUTTON) {
        return {
          text:
            "Te envío el formulario como archivo. Ábrelo, completa cada línea y envíamelo aquí adjunto. " +
            "Si no puedes editarlo, copia el texto, rellénalo y pégalo en un mensaje.",
          document: { name: "perfil.txt", content: renderProfileTemplate(profiles.get()) },
        };
      }

      // The health notice goes with the first message of any kind, before anything else.
      let prefix = "";
      if (settings.get(DISCLAIMER_SETTING) === null) {
        settings.set(DISCLAIMER_SETTING, new Date().toISOString());
        prefix = `${START_DISCLAIMER}\n\n`;
      }
      // With the profile incomplete, the first message (or /start) gets the form, not the model.
      const firstContact = settings.get(KEYBOARD_SETTING) === null;
      if ((START_COMMAND.test(text) || firstContact) && !profileComplete()) {
        const how =
          formUrl === null
            ? `pulsa «${FILE_ONLY_BUTTON}», aquí abajo, y te lo envío como archivo para que lo rellenes.`
            : `pulsa «${FORM_BUTTON}», aquí abajo, y completa el formulario: son un par de minutos. ` +
              `Si no se abre, pulsa «${FILE_BUTTON}» y te lo envío como archivo.`;
        return { text: `${prefix}Hola. Para preparar tu plan necesito conocerte: ${how}`, keyboard: formKeyboard() };
      }
      return managerTurn(msg.text, prefix);
    });
}

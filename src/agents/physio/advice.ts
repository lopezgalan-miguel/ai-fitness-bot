/**
 * Safety net of the health notice. The rule lives in the fixed prompts; if an answer about an injury
 * still does not recommend seeing a professional, the code adds this line.
 */
export const PROFESSIONAL_ADVICE = "Consulta a un profesional sanitario (fisioterapeuta o médico) para que valore la lesión o la molestia.";

/** Verbs that recommend going to a professional: acudir, ir, consultar, ver, valorar and pedir cita. */
const VERB =
  "(?:acud(?:ir|e|a|as|an)" +
  "|ir|ve|vaya|vayas|vayan" +
  "|consult(?:ar|a|e|es|en|arlo|arla|arle)|consúlta(?:lo|la|le)" +
  "|ver(?:te|lo|la|le|telo|tela|selo|sela)?|vea|veas|vean" +
  "|valor(?:ar|a|e|es|en|arlo|arla)|valóra(?:lo|la)" +
  "|pid(?:e|a|as)\\s+(?:una\\s+)?cita|pedir\\s+(?:una\\s+)?cita)";

/** Who to see: a health professional, a physiotherapist or a doctor. */
const PROFESSIONAL = "(?:profesional(?:es)?|fisioterapeutas?|fisios?|médic[oa]s?|traumatólog[oa]s?)";

/**
 * The verb, then the professional in the same sentence and a few words later: «que te lo vea un
 * fisioterapeuta», «ve cuanto antes al médico», «consulta a un profesional sanitario».
 */
const RECOMMENDATION = new RegExp(`(?<!\\p{L})${VERB}(?!\\p{L})[^.!?;:\\n]{0,40}?(?<!\\p{L})${PROFESSIONAL}(?!\\p{L})`, "giu");

/** A recommendation that is denied earlier in its sentence: «no hace falta que lo vea un médico». */
const DENIAL = /(?<!\p{L})(?:no\s+(?:hace\s+falta|es\s+necesario|necesitas?|tienes\s+que|tiene\s+que|hay\s+que)|sin\s+necesidad\s+de)(?!\p{L})/iu;

/**
 * Whether the text recommends seeing a professional, in any words. A mere mention («no sustituyo a un
 * profesional», «el fisio la ha revisado») is not a recommendation.
 */
export function recommendsProfessional(text: string): boolean {
  for (const match of text.matchAll(RECOMMENDATION)) {
    const before = text.slice(0, match.index);
    const sentence = before.slice(Math.max(...[".", "!", "?", ";", ":", "\n"].map((mark) => before.lastIndexOf(mark))) + 1);
    if (!DENIAL.test(sentence)) return true;
  }
  return false;
}

/** The answer with the professional advice, added only when it does not recommend a professional already. */
export function withProfessionalAdvice(reply: string): string {
  return recommendsProfessional(reply) ? reply : `${reply}\n\n${PROFESSIONAL_ADVICE}`;
}

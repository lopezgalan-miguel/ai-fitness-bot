/** Who prepared a reply: the label the user sees on top of each message, in every channel. */
export const SPEAKERS = {
  manager: { icon: "🧭", name: "Manager" },
  dietitian: { icon: "🥗", name: "Dietista" },
  trainer: { icon: "🏋️", name: "Entrenador" },
  physio: { icon: "🩺", name: "Fisioterapeuta" },
} as const;

export type Speaker = keyof typeof SPEAKERS;

export function formatReply(speaker: Speaker, text: string): string {
  const { icon, name } = SPEAKERS[speaker];
  return `${icon} ${name}\n${text}`;
}

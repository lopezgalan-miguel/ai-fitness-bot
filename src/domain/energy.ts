import { exerciseKey, type Intensity } from "./training.ts";

/** Where the MET values come from. 1 MET is 1 kcal per kg and hour, the cost of resting included. */
export const ENERGY_SOURCE =
  "Herrmann SD et al. 2024 Adult Compendium of Physical Activities. Journal of Sport and Health Science, 2024;13(1):6-12 (pacompendium.com)";

type Mets = Record<Intensity, number>;
const same = (met: number): Mets => ({ low: met, moderate: met, high: met });

/**
 * MET of each activity by its name, the first match wins. The values are those of the Compendium, with their
 * codes; which code stands for each intensity is a practical choice of this project.
 */
const ACTIVITIES: readonly (readonly [RegExp, Mets])[] = [
  // 01214, 01200, 01270
  [/\b(bici(cleta)? estatica|spinning|ciclo ?indoor)\b/, { low: 4, moderate: 6.8, high: 9 }],
  // 01015, 01016, 01017
  [/\b(bici|bicicleta|ciclismo|mtb)\b/, { low: 4.3, moderate: 7, high: 9 }],
  // 02210, 02210, 02214
  [/\b(hiit|tabata)\b/, { low: 7, moderate: 7, high: 11 }],
  // 02034, 02035, 02040
  [/\b(circuitos?|crossfit|funcional)\b/, { low: 3.5, moderate: 5, high: 7.5 }],
  // 15425, 15430, 15433
  [/\bjudo\b/, { low: 5.3, moderate: 10.3, high: 11.3 }],
  // 15425, 15457, 15430
  [/\bkick ?boxing\b/, { low: 5.3, moderate: 7.3, high: 10.3 }],
  // 15425, 15430
  [/\b(karate|taekwondo|jiu ?jitsu|jujitsu|bjj|muay thai|mma|aikido|krav maga|artes marciales)\b/, { low: 5.3, moderate: 10.3, high: 10.3 }],
  // 15110, 15120, 15100
  [/\b(boxeo|boxear)\b/, { low: 5.8, moderate: 7.8, high: 12.3 }],
  // 15730
  [/\b(lucha|grappling)\b/, same(6)],
  // 15610, 15605
  [/\bfutbol\b/, { low: 7, moderate: 7, high: 9.5 }],
  // 15050, 15055, 15040
  [/\bbaloncesto\b/, { low: 6, moderate: 7.5, high: 8 }],
  // 15330
  [/\bbalonmano\b/, same(8)],
  // 15720, 15710, 15711
  [/\b(voleibol|voley)\b/, { low: 3, moderate: 4, high: 6 }],
  // 15695, 15675, 15676
  [/\btenis\b(?! de mesa)/, { low: 5, moderate: 6.8, high: 8 }],
  // The Compendium has no padel: doubles tennis stands for it (15685, 15680).
  [/\bpadel\b/, { low: 4.5, moderate: 6, high: 6 }],
  // 15537, 15535
  [/\b(escalada|escalar|boulder|rocodromo)\b/, { low: 5.8, moderate: 5.8, high: 7.3 }],
  // 15552, 15551, 15550
  [/\b(comba|saltar a la cuerda)\b/, { low: 8.3, moderate: 11.8, high: 12.3 }],
  // 12020, 12030, 12060
  [/\b(carrera|correr|running|footing|trote|rodaje)\b/, { low: 7.5, moderate: 8.5, high: 10.5 }],
  // 17081, 17082, 17012
  [/\b(senderismo|montana|trekking)\b/, { low: 3.8, moderate: 5.3, high: 7.8 }],
  // 17152, 17190, 17200
  [/\b(caminar|caminata|andar|paseo|pasear)\b/, { low: 2.8, moderate: 3.8, high: 4.8 }],
  // 18240, 18290, 18230
  [/\b(natacion|nadar)\b/, { low: 5.8, moderate: 8, high: 9.8 }],
  // 02048, 02049
  [/\beliptica\b/, { low: 5, moderate: 5, high: 9 }],
  // 02071, 02070
  [/\bremo\b/, { low: 5, moderate: 5, high: 7.3 }],
  // 17133, 17131, 17134
  [/\bescaleras?\b/, { low: 4.5, moderate: 6.8, high: 9.3 }],
  // 02005, 02006
  [/\b(baile|bailar|danza|zumba|aerobic)\b/, { low: 4.8, moderate: 4.8, high: 8 }],
  // 02175, 02175, 02160
  [/\byoga\b/, { low: 2.3, moderate: 2.3, high: 4 }],
  // 02103, 02105
  [/\bpilates\b/, { low: 1.8, moderate: 2.8, high: 2.8 }],
  // 02101
  [/\b(estiramientos?|estirar|movilidad|flexibilidad)\b/, same(2.3)],
  // 02054, 02050
  [/\b(fuerza|pesas|musculacion|gimnasio)\b/, { low: 3.5, moderate: 3.5, high: 6 }],
];

/** The MET of an activity, or null if the Compendium's values here do not cover it: nothing is made up. */
export function activityMet(type: string, intensity: Intensity): number | null {
  const name = exerciseKey(type);
  return ACTIVITIES.find(([pattern]) => pattern.test(name))?.[1][intensity] ?? null;
}

/** From this perceived effort (1 to 10) a strength session counts as vigorous: a practical choice. */
const VIGOROUS_EFFORT = 8;

/** Weights, several exercises (02054), or vigorous (02050). */
export const strengthMet = (perceivedEffort: number | null): number => (perceivedEffort !== null && perceivedEffort >= VIGOROUS_EFFORT ? 6 : 3.5);

export const burnedKcal = (met: number, weightKg: number, minutes: number): number => Math.round((met * weightKg * minutes) / 60);

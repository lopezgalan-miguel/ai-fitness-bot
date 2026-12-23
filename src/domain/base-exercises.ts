import type { Exercise } from "./training.ts";

type Extra = Partial<Omit<Exercise, "name" | "muscleGroup">>;
const ex = (name: string, muscleGroup: Exercise["muscleGroup"], extra: Extra = {}): Exercise => ({
  name,
  muscleGroup,
  aliases: [],
  secondaryGroups: [],
  patterns: [],
  equipment: "bodyweight",
  ...extra,
});
/** A variant of a movement: the user moves up a level when the range is done. */
const variant = (family: string, level: number, name: string, muscleGroup: Exercise["muscleGroup"], extra: Extra) =>
  ex(name, muscleGroup, { family, level, ...extra });

const push: Extra = { secondaryGroups: ["triceps", "shoulders", "abs"], patterns: ["horizontal_push", "wrist_load"] };
const pullUp: Extra = { secondaryGroups: ["biceps", "forearms"], patterns: ["vertical_pull", "overhead", "grip"], needs: ["pull_up_bar"] };
const row: Extra = { secondaryGroups: ["biceps"], patterns: ["horizontal_pull", "grip"] };
const overhead: Extra = { secondaryGroups: ["triceps"], patterns: ["overhead", "wrist_load"] };
const squat: Extra = { secondaryGroups: ["glutes"], patterns: ["squat"] };
const lunge: Extra = { secondaryGroups: ["glutes", "hamstrings"], patterns: ["lunge", "squat"] };
const bridge: Extra = { secondaryGroups: ["hamstrings"], patterns: ["hip_hinge"] };
const jump: Extra = { secondaryGroups: ["glutes", "calves"], patterns: ["squat", "impact"], explosive: true };
const hold = { measure: "seconds" } as const;
const band = { equipment: "band" } as const;

/**
 * The exercises every bot knows, before the author's list (config/exercises.seed.json, which wins):
 * what can be done without machines, the variants of calisthenics, and power and combat work. Nothing
 * here is about the user.
 */
export const BASE_EXERCISES: readonly Exercise[] = [
  // Push
  variant("flexiones", 1, "Flexiones en la pared", "chest", { ...push, aliases: ["flexiones de pared"] }),
  variant("flexiones", 2, "Flexiones con manos elevadas", "chest", { ...push, aliases: ["flexiones inclinadas"] }),
  variant("flexiones", 3, "Flexiones de rodillas", "chest", push),
  variant("flexiones", 4, "Flexiones", "chest", { ...push, aliases: ["push-ups", "flexiones de brazos"] }),
  variant("flexiones", 5, "Flexiones con pies elevados", "chest", { ...push, aliases: ["flexiones declinadas"] }),
  variant("flexiones", 6, "Flexiones diamante", "chest", push),
  variant("flexiones", 7, "Flexiones arqueras", "chest", { ...push, aliases: ["archer push-ups"] }),
  variant("flexiones", 8, "Flexiones a una mano", "chest", push),
  ex("Flexiones explosivas", "chest", { ...push, patterns: ["horizontal_push", "wrist_load", "impact"], explosive: true, aliases: ["flexiones con palmada", "flexiones pliométricas"] }),
  variant("flexiones verticales", 1, "Flexiones en pica", "shoulders", { ...overhead, aliases: ["pike push-ups"] }),
  variant("flexiones verticales", 2, "Flexiones en pica con pies elevados", "shoulders", overhead),
  variant("flexiones verticales", 3, "Flexiones en pino contra la pared", "shoulders", { ...overhead, aliases: ["handstand push-ups"] }),
  ex("Pino contra la pared", "shoulders", { ...overhead, ...hold, aliases: ["pino", "handstand"] }),
  variant("fondos", 1, "Fondos en paralelas con apoyo de pies", "chest", { ...push, needs: ["parallel_bars"] }),
  variant("fondos", 2, "Fondos en paralelas", "chest", { ...push, needs: ["parallel_bars"], aliases: ["fondos", "dips"] }),
  ex("Flexiones con manos juntas de rodillas", "triceps", { secondaryGroups: ["chest"], patterns: ["horizontal_push", "wrist_load"] }),
  // Pull
  variant("remo invertido", 1, "Remo invertido con rodillas flexionadas", "back", { ...row, needs: ["pull_up_bar"] }),
  variant("remo invertido", 2, "Remo invertido", "back", { ...row, needs: ["pull_up_bar"], aliases: ["remo con peso corporal", "australian pull-ups"] }),
  variant("remo invertido", 3, "Remo invertido con pies elevados", "back", { ...row, needs: ["pull_up_bar"] }),
  variant("dominadas", 1, "Suspensión activa en barra", "back", { ...pullUp, ...hold, aliases: ["colgarse de la barra", "dead hang"] }),
  variant("dominadas", 2, "Dominadas negativas", "back", { ...pullUp, aliases: ["dominadas excéntricas"] }),
  variant("dominadas", 3, "Dominadas", "back", { ...pullUp, aliases: ["dominadas pronas", "pull-ups"] }),
  variant("dominadas", 4, "Dominadas arqueras", "back", { ...pullUp, aliases: ["archer pull-ups"] }),
  ex("Dominadas con goma", "back", { ...pullUp, ...band }),
  ex("Dominadas supinas", "back", { ...pullUp, aliases: ["chin-ups"] }),
  ex("Dominadas explosivas", "back", { ...pullUp, explosive: true }),
  ex("Remo con mochila", "back", { ...row, patterns: ["horizontal_pull", "hip_hinge", "grip"], aliases: ["remo con mochila cargada"] }),
  ex("Remo con goma", "back", { ...row, ...band }),
  ex("Jalón con goma", "back", { ...band, secondaryGroups: ["biceps"], patterns: ["vertical_pull", "overhead", "grip"] }),
  ex("Superman", "back", { secondaryGroups: ["glutes", "hamstrings"], aliases: ["extensión lumbar en el suelo"] }),
  ex("Ángeles de nieve invertidos", "back", { secondaryGroups: ["shoulders"], patterns: ["overhead"], aliases: ["reverse snow angels"] }),
  ex("Elevaciones en Y boca abajo", "shoulders", { secondaryGroups: ["back"], patterns: ["overhead"] }),
  ex("Separaciones con goma", "shoulders", { ...band, secondaryGroups: ["back"], patterns: ["horizontal_pull"], aliases: ["band pull-apart"] }),
  ex("Press de hombros con goma", "shoulders", { ...band, secondaryGroups: ["triceps"], patterns: ["overhead"] }),
  ex("Curl con goma", "biceps", { ...band, patterns: ["grip"] }),
  ex("Extensión de tríceps con goma", "triceps", { ...band, patterns: ["grip"] }),
  // Legs
  variant("sentadilla sin carga", 1, "Sentadilla a una silla", "quads", { ...squat, aliases: ["sentarse y levantarse de una silla"] }),
  variant("sentadilla sin carga", 2, "Sentadilla sin peso", "quads", { ...squat, aliases: ["sentadilla con peso corporal", "air squat"] }),
  variant("sentadilla sin carga", 3, "Sentadilla búlgara sin peso", "quads", { ...lunge }),
  variant("sentadilla sin carga", 4, "Sentadilla a una pierna asistida", "quads", { ...lunge, aliases: ["pistol asistida"] }),
  variant("sentadilla sin carga", 5, "Sentadilla a una pierna", "quads", { ...lunge, aliases: ["pistol squat"] }),
  ex("Sentadilla con mochila", "quads", { ...squat, patterns: ["squat", "axial_load"] }),
  ex("Zancadas sin peso", "quads", { ...lunge }),
  ex("Zancada hacia atrás", "quads", { ...lunge }),
  ex("Zancada lateral", "quads", { ...lunge }),
  ex("Subida a un escalón", "quads", { ...lunge, aliases: ["step-up sin peso"] }),
  ex("Sentadilla isométrica en la pared", "quads", { ...squat, ...hold, aliases: ["wall sit"] }),
  variant("puente de glúteos", 1, "Puente de glúteos", "glutes", bridge),
  variant("puente de glúteos", 2, "Puente de glúteos a una pierna", "glutes", bridge),
  variant("puente de glúteos", 3, "Hip thrust a una pierna sin peso", "glutes", bridge),
  ex("Abducción de cadera tumbado de lado", "glutes"),
  ex("Peso muerto a una pierna sin peso", "hamstrings", { secondaryGroups: ["glutes", "back"], patterns: ["hip_hinge", "lunge"] }),
  ex("Buenos días sin peso", "hamstrings", { secondaryGroups: ["glutes", "back"], patterns: ["hip_hinge"] }),
  ex("Peso muerto rumano con mochila", "hamstrings", { secondaryGroups: ["glutes", "back"], patterns: ["hip_hinge", "axial_load", "grip"] }),
  variant("curl femoral sin carga", 1, "Curl femoral deslizante", "hamstrings", { secondaryGroups: ["glutes"], aliases: ["curl femoral con toalla"] }),
  variant("curl femoral sin carga", 2, "Curl nórdico", "hamstrings", { aliases: ["nordic curl"] }),
  variant("gemelos sin carga", 1, "Elevación de gemelos sin peso", "calves", {}),
  variant("gemelos sin carga", 2, "Elevación de gemelos a una pierna", "calves", {}),
  // Trunk
  variant("plancha", 1, "Plancha de rodillas", "abs", { ...hold, secondaryGroups: ["shoulders"] }),
  variant("plancha", 2, "Plancha", "abs", { ...hold, secondaryGroups: ["shoulders"], aliases: ["plancha abdominal", "plank"] }),
  variant("plancha", 3, "Hollow hold", "abs", { ...hold, patterns: ["overhead"], aliases: ["barquito cóncavo"] }),
  ex("Plancha lateral", "abs", { ...hold, secondaryGroups: ["shoulders", "glutes"] }),
  ex("Plancha con toque de hombros", "abs", { secondaryGroups: ["shoulders"], patterns: ["wrist_load"] }),
  ex("Bird dog", "abs", { secondaryGroups: ["glutes", "back"], patterns: ["wrist_load"] }),
  ex("Dead bug", "abs", { patterns: ["overhead"], aliases: ["bicho muerto"] }),
  ex("Escaladores", "abs", { secondaryGroups: ["shoulders", "quads"], patterns: ["wrist_load"], aliases: ["mountain climbers"] }),
  ex("Elevación de piernas tumbado", "abs", { patterns: ["spinal_flexion"] }),
  ex("Rotación de tronco con goma", "abs", { ...band, secondaryGroups: ["shoulders"], patterns: ["spinal_rotation"], explosive: true }),
  // Skills of calisthenics
  variant("L-sit", 1, "L-sit agrupado", "abs", { ...hold, secondaryGroups: ["triceps", "quads"], patterns: ["wrist_load"] }),
  variant("L-sit", 2, "L-sit", "abs", { ...hold, secondaryGroups: ["triceps", "quads"], patterns: ["wrist_load"] }),
  variant("front lever", 1, "Front lever agrupado", "back", { ...hold, secondaryGroups: ["abs"], patterns: ["horizontal_pull", "overhead", "grip"], needs: ["pull_up_bar"] }),
  variant("front lever", 2, "Front lever agrupado avanzado", "back", { ...hold, secondaryGroups: ["abs"], patterns: ["horizontal_pull", "overhead", "grip"], needs: ["pull_up_bar"] }),
  // Power, running and combat
  ex("Sentadilla con salto", "quads", { ...jump, aliases: ["jump squat"] }),
  ex("Salto al cajón", "quads", { ...jump, equipment: "other", aliases: ["box jump"] }),
  ex("Salto horizontal", "glutes", { ...jump, secondaryGroups: ["quads", "hamstrings", "calves"], aliases: ["salto de longitud a pies juntos"] }),
  ex("Zancada con salto", "quads", { ...jump, patterns: ["lunge", "squat", "impact"] }),
  ex("Saltos de tobillo", "calves", { patterns: ["impact"], explosive: true, aliases: ["pogo jumps"] }),
  ex("Skipping", "calves", { ...hold, secondaryGroups: ["quads"], patterns: ["impact"], explosive: true, aliases: ["rodillas arriba"] }),
  ex("Salto a la comba", "calves", { ...hold, secondaryGroups: ["forearms"], patterns: ["impact"], equipment: "other", aliases: ["comba"] }),
  ex("Lanzamiento de balón medicinal con giro", "abs", { equipment: "other", secondaryGroups: ["shoulders"], patterns: ["spinal_rotation"], explosive: true }),
  ex("Lanzamiento de balón medicinal desde el pecho", "chest", { equipment: "other", secondaryGroups: ["triceps", "shoulders"], patterns: ["horizontal_push"], explosive: true }),
  ex("Golpe de landmine", "shoulders", { equipment: "barbell", secondaryGroups: ["triceps", "abs"], patterns: ["overhead", "spinal_rotation"], explosive: true, aliases: ["landmine punch"] }),
  ex("Push press", "shoulders", { equipment: "barbell", secondaryGroups: ["triceps", "quads"], patterns: ["overhead", "axial_load", "wrist_load"], explosive: true }),
  ex("Swing con kettlebell", "glutes", { equipment: "kettlebell", secondaryGroups: ["hamstrings", "back", "forearms"], patterns: ["hip_hinge", "grip", "axial_load"], explosive: true, aliases: ["kettlebell swing"] }),
  ex("Sentadilla goblet con kettlebell", "quads", { ...squat, equipment: "kettlebell", patterns: ["squat", "axial_load", "grip"] }),
  ex("Paseo del granjero", "forearms", { ...hold, equipment: "dumbbell", secondaryGroups: ["back", "abs"], patterns: ["grip", "axial_load"], aliases: ["farmer walk"] }),
];

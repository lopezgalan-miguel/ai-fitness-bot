/**
 * Ways of doing the sets of an exercise besides straight sets. With the same volume none gains more
 * muscle or strength (sources in knowledge/criterios-entrenamiento.md): they save time, manage fatigue or
 * add variety. The percentages and rests are practical figures.
 */
export const METHODS = ["pyramid", "reverse_pyramid", "top_set_backoff", "drop_set", "rest_pause", "cluster", "emom"] as const;
export type Method = (typeof METHODS)[number];

export const METHOD_LABELS: Record<Method, string> = {
  pyramid: "pirámide",
  reverse_pyramid: "pirámide inversa",
  top_set_backoff: "serie pesada y descarga",
  drop_set: "drop set",
  rest_pause: "rest-pause",
  cluster: "cluster",
  emom: "EMOM",
};

/** How to do it, for the user. */
export const METHOD_HOW: Record<Method, string> = {
  pyramid: "sube la carga en cada serie y baja las repeticiones, del máximo al mínimo del rango",
  reverse_pyramid: "la primera serie es la más pesada, ya caliente; en cada una de las siguientes baja un poco la carga y haz más repeticiones",
  top_set_backoff: "haz una primera serie pesada y las demás con un 10 % menos de carga",
  drop_set: "solo en la última serie: al terminar, baja la carga un 20 o 25 % y sigue sin descansar",
  rest_pause: "solo en la última serie: descansa de 15 a 20 segundos y saca unas repeticiones más, una o dos veces",
  cluster: "parte cada serie en bloques de 2 o 3 repeticiones, con 15 o 20 segundos entre ellos",
  emom: "empieza una serie al comenzar cada minuto y descansa lo que sobre",
};

/** The ones that go near failure or need practice: not for a beginner. */
export const HARD_METHODS: readonly Method[] = ["drop_set", "rest_pause", "cluster", "reverse_pyramid", "top_set_backoff"];
/** The ones that pile up fatigue: not on heavy lifts that load the spine, nor on explosive ones. */
export const FATIGUE_METHODS: readonly Method[] = ["drop_set", "rest_pause"];

type Entry = {
  method?: Method | undefined;
  superset?: string | undefined;
  restSec?: number | undefined;
  tempo?: string | undefined;
  loadPct?: number | undefined;
  loadKg?: number | undefined;
};

/** How an exercise is done, in short pieces: «superserie A», «descanso 90 s», «80 % del máximo…». */
export function methodDetails(entry: Entry, day: readonly Entry[]): string[] {
  const { method, superset, restSec, tempo, loadPct, loadKg } = entry;
  const together = day.filter((e) => e.superset === superset).length;
  return [
    ...(superset === undefined ? [] : [`${together > 2 ? "circuito" : "superserie"} ${superset}`]),
    ...(method === undefined ? [] : [METHOD_LABELS[method]]),
    ...(loadPct === undefined ? [] : [`${loadPct} % del máximo estimado${loadKg === undefined ? "" : `, para empezar ${String(loadKg).replace(".", ",")} kg`}`]),
    ...(tempo === undefined ? [] : [`tempo ${tempo}`]),
    ...(restSec === undefined ? [] : [`descanso ${restSec} s`]),
  ];
}

/** What each method used means, once each. */
export function methodNotes(entries: readonly Entry[]): string[] {
  const used = METHODS.filter((method) => entries.some((e) => e.method === method));
  return [
    ...(entries.some((e) => e.superset !== undefined)
      ? ["Superserie o circuito: haz una serie de cada ejercicio con la misma letra, seguidas, y descansa al terminar la vuelta."]
      : []),
    ...used.map((method) => `${METHOD_LABELS[method][0]!.toUpperCase()}${METHOD_LABELS[method].slice(1)}: ${METHOD_HOW[method]}.`),
    ...(entries.some((e) => e.tempo !== undefined) ? ["Tempo: segundos de bajada, de pausa abajo y de subida; X es subir lo más rápido posible."] : []),
  ];
}

/** Sets of the easy week: half, rounded up. */
export const deloadSets = (sets: number) => Math.ceil(sets / 2);

type Timed = Entry & { sets: number; repMin: number; repMax: number; unit?: "seconds" | undefined; kind?: string | undefined };
/** Practical figures for the estimate: seconds per rep and between sets when the routine does not say, and the warm-up. */
const REP_SEC = 4;
const REST_SEC = 90;
const FLEXIBILITY_REST_SEC = 10;
const WARM_UP_MIN = 5;

/** Roughly how long the exercises of a day take, in minutes: work, rests (one per round in a superset) and warm-up. */
export function sessionMinutes(entries: readonly Timed[]): number {
  if (entries.length === 0) return 0;
  const seconds = entries.reduce((sum, e, i) => {
    if (e.method === "emom") return sum + e.sets * 60;
    const middle = (e.repMin + e.repMax) / 2;
    const perRep = e.tempo === undefined ? REP_SEC : e.tempo.split("-").reduce((total, part) => total + (part === "X" ? 1 : Number(part)), 0);
    const work = e.unit === "seconds" ? middle : middle * perRep;
    const goesOn = e.superset !== undefined && entries[i + 1]?.superset === e.superset;
    const rest = goesOn ? 0 : (e.restSec ?? (e.kind === undefined ? REST_SEC : FLEXIBILITY_REST_SEC));
    return sum + e.sets * (work + rest);
  }, 0);
  return Math.round(seconds / 60) + WARM_UP_MIN;
}

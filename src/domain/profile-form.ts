import { ACTIVITY_LEVELS, EXPERIENCE_LEVELS, profileSchema, WEEKDAYS, type Profile } from "./profile.ts";

/**
 * The profile as a form: a .txt template for any client and the JSON the Telegram Mini App sends.
 * Both are read by code with the same schema as `update_profile`; the model never parses them.
 */

export const PROFILE_TEMPLATE_HEADER = "FORMULARIO DE PERFIL";

/** `injuries`: what the user tells about current injuries, apart from the profile: it goes to the physio. */
export type FormResult = { patch: Profile; errors: string[]; injuries?: string };

const INJURIES_LABEL = "Lesiones";
const INJURIES_HINT =
  "Lesiones o molestias que tengas ahora: zona, desde cuándo y si tienes diagnóstico; vacío si no tienes. " +
  "No se guardan en el perfil: se las paso al fisioterapeuta";
const MAX_INJURIES_TEXT = 1000;
const injuriesText = (value: unknown): string | undefined => {
  if (typeof value !== "string") return undefined;
  const text = value.replace(/\s+/g, " ").trim().slice(0, MAX_INJURIES_TEXT);
  return text === "" ? undefined : text;
};

type Key = keyof Profile;
type Field = {
  key: Key;
  label: string;
  /** Shown above the line in the template and after a wrong value. */
  hint: string;
  /** Spanish text to the stored value; undefined when it cannot be read. */
  read: (raw: string) => unknown;
  /** Stored value to Spanish text, for a template filled with the current profile. */
  write: (value: never) => string;
};

const plain = (text: string) =>
  text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();

/**
 * The whole value must be one number, with an optional unit: «70 o 75» is not 70. A separator
 * followed by exactly three digits («1.200») could be thousands or decimals, so it is not read.
 */
const number = (raw: string): number | undefined => {
  const match = /^(\d+(?:[.,]\d+)?)\s*(cm|m|kg|kilos?|€|eur|euros?|%)?$/i.exec(raw.trim());
  if (!match || /[.,]\d{3}$/.test(match[1]!)) return undefined;
  return Number(match[1]!.replace(",", "."));
};
const writeNumber = (value: number) => String(value).replace(".", ",");

const NONE = new Set(["ninguno", "ninguna", "nada", "-"]);
const list = (raw: string): string[] =>
  NONE.has(plain(raw).replace(/[.!]+$/, ""))
    ? []
    : raw
        .split(/[,;\n]/)
        .map((item) => item.trim())
        .filter((item) => item !== "");
const writeList = (value: string[]) => (value.length === 0 ? "ninguno" : value.join(", "));

const text = (raw: string) => raw.trim();
/** One line in the template: a line break would read as a new field or as help. */
const writeText = (value: string) => value.replace(/\s*\n\s*/g, " ");

function choice<T extends string>(names: Record<string, T>) {
  return (raw: string): T | undefined => names[plain(raw)];
}

const YES_NO: Record<string, boolean> = { si: true, s: true, no: false, n: false };

const SEX: Record<string, "M" | "F"> = { hombre: "M", masculino: "M", h: "M", mujer: "F", femenino: "F", f: "F" };
const ACTIVITY_ES: Record<(typeof ACTIVITY_LEVELS)[number], string> = {
  sedentary: "sedentaria",
  light: "ligera",
  moderate: "moderada",
  intense: "intensa",
  veryIntense: "muy intensa",
};
const EXPERIENCE_ES: Record<(typeof EXPERIENCE_LEVELS)[number], string> = {
  beginner: "principiante",
  intermediate: "intermedia",
  advanced: "avanzada",
};
export const DAY_ES: Record<(typeof WEEKDAYS)[number], string> = {
  mon: "lunes",
  tue: "martes",
  wed: "miércoles",
  thu: "jueves",
  fri: "viernes",
  sat: "sábado",
  sun: "domingo",
};

/** Spanish names, feminine and masculine, to the stored value. */
function namesOf<T extends string>(es: Record<T, string>): Record<string, T> {
  const names: Record<string, T> = {};
  for (const [value, name] of Object.entries(es) as [T, string][]) {
    names[plain(name)] = value;
    names[plain(name).replace(/a$/, "o")] = value;
  }
  return names;
}

const DAYS: Record<string, (typeof WEEKDAYS)[number]> = {};
for (const [value, name] of Object.entries(DAY_ES) as [(typeof WEEKDAYS)[number], string][]) {
  DAYS[plain(name)] = value;
  DAYS[plain(name).slice(0, 3)] = value;
}

function readDays(raw: string): string[] | undefined {
  const days: string[] = [];
  for (const item of raw.split(/,|;|\sy\s/)) {
    if (item.trim() === "") continue;
    const day = DAYS[plain(item)];
    if (day === undefined) return undefined;
    if (!days.includes(day)) days.push(day);
  }
  return days;
}

function readDate(raw: string): string | undefined {
  const value = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const match = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  if (!match) return undefined;
  return `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}`;
}
const writeDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};

/** In template order, which is also the interview order. */
const FIELDS: Field[] = [
  { key: "goal", label: "Objetivo", hint: "qué quieres conseguir y en qué plazo", read: text, write: writeText },
  { key: "sex", label: "Sexo", hint: "escribe hombre o mujer", read: choice(SEX), write: (v: "M" | "F") => (v === "M" ? "hombre" : "mujer") },
  { key: "birthDate", label: "Fecha de nacimiento", hint: "día/mes/año, por ejemplo 10/04/1992", read: readDate, write: writeDate },
  {
    key: "heightCm",
    label: "Altura",
    hint: "en centímetros, por ejemplo 178",
    read: (raw) => {
      const value = number(raw);
      return value !== undefined && value < 3 ? Math.round(value * 100) : value;
    },
    write: writeNumber,
  },
  { key: "weightKg", label: "Peso", hint: "en kilos, por ejemplo 72,5", read: number, write: writeNumber },
  {
    key: "bodyFatPct",
    label: "Grasa corporal",
    hint: "en %, si tienes una medición propia (bioimpedancia u otra); vacío si no la tienes",
    read: number,
    write: writeNumber,
  },
  {
    key: "activityLevel",
    label: "Actividad diaria",
    hint: "fuera del entreno: sedentaria, ligera, moderada, intensa o muy intensa",
    read: choice(namesOf(ACTIVITY_ES)),
    write: (v: (typeof ACTIVITY_LEVELS)[number]) => ACTIVITY_ES[v],
  },
  {
    key: "experience",
    label: "Experiencia entrenando",
    hint: "principiante, intermedia o avanzada",
    read: choice(namesOf(EXPERIENCE_ES)),
    write: (v: (typeof EXPERIENCE_LEVELS)[number]) => EXPERIENCE_ES[v],
  },
  {
    key: "trainingDays",
    label: "Días de entreno",
    hint: "días de la semana separados por comas, por ejemplo lunes, miércoles, viernes",
    read: readDays,
    write: (v: (typeof WEEKDAYS)[number][]) => v.map((d) => DAY_ES[d]).join(", "),
  },
  { key: "equipment", label: "Equipamiento", hint: "lo que tienes para entrenar, separado por comas", read: list, write: writeList },
  { key: "foodPreferences", label: "Comida que te gusta", hint: "separada por comas", read: list, write: writeList },
  {
    key: "foodExclusions",
    label: "Alimentos que no comes",
    hint: "o no toleras, separados por comas; «ninguno» si no hay",
    read: list,
    write: writeList,
  },
  { key: "schedule", label: "Horarios de comida", hint: "por ejemplo desayuno 8:00, comida 14:30, cena 21:00", read: text, write: writeText },
  { key: "weeklyFoodBudgetEur", label: "Presupuesto semanal", hint: "para comida, en euros", read: number, write: writeNumber },
  {
    key: "hasDietedBefore",
    label: "Dietas antes",
    hint: "¿has seguido alguna dieta antes? sí o no",
    read: (raw) => YES_NO[plain(raw).replace(/[.!]+$/, "")],
    write: (v: boolean) => (v ? "sí" : "no"),
  },
  {
    key: "otherNotes",
    label: "Otros datos",
    hint: "algo duradero que importe para la dieta o el entreno: una enfermedad, medicación, embarazo, turnos de trabajo…",
    read: text,
    write: writeText,
  },
];

const LABEL_ERROR = (field: Field, shown: string) => `${field.label}: «${shown}» no es válido; ${field.hint}.`;

/** Validates one value against the profile schema, so the form accepts exactly what `update_profile` accepts. */
function accept(field: Field, value: unknown): boolean {
  return value !== undefined && profileSchema.shape[field.key].safeParse(value).success;
}

/** The .txt template, filled with the current profile when there is one. */
export function renderProfileTemplate(profile: Profile | null): string {
  const lines = [
    PROFILE_TEMPLATE_HEADER,
    "# Completa cada línea después de los dos puntos y envía este archivo al chat, o copia y pega el texto.",
    "# Las líneas que empiezan por # son ayuda. Lo que dejes vacío no cambia.",
    "",
  ];
  for (const field of FIELDS) {
    const value = profile?.[field.key];
    lines.push(`# ${field.hint.charAt(0).toUpperCase()}${field.hint.slice(1)}`);
    lines.push(`${field.label}: ${value === undefined ? "" : field.write(value as never)}`);
  }
  // Never filled in: injuries live in their own table, through the physio.
  lines.push(`# ${INJURIES_HINT}`, `${INJURIES_LABEL}: `);
  return `${lines.join("\n")}\n`;
}

export function isProfileTemplate(text: string): boolean {
  return text.trimStart().startsWith(PROFILE_TEMPLATE_HEADER);
}

/** Reads a filled template: valid fields go to the patch, each wrong one becomes an error. */
/** «Etiqueta: …»: only letters and spaces before the colon, so «comida 14:30» is not one. */
const LABEL_LINE = /^([\p{L} ]{2,40}):/u;
const sameText = (a: string, b: string) => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();
const shorten = (value: string) => (value.length > 60 ? `${value.slice(0, 57)}…` : value);

/**
 * Reads a filled template: valid fields go to the patch, each wrong one becomes an error. With
 * the current profile, a line sent back exactly as the template wrote it is not a change: the
 * template cannot always write a value faithfully (line breaks, commas inside a list item).
 */
export function parseProfileTemplate(text: string, current: Profile = {}): FormResult {
  const raw = new Map<Field | typeof INJURIES_LABEL, string>();
  const errors: string[] = [];
  let field: Field | typeof INJURIES_LABEL | null = null;
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#") || trimmed === PROFILE_TEMPLATE_HEADER) continue;
    const label = LABEL_LINE.exec(trimmed);
    const known: Field | typeof INJURIES_LABEL | undefined =
      label === null
        ? undefined
        : plain(label[1]!) === plain(INJURIES_LABEL)
          ? INJURIES_LABEL
          : FIELDS.find((f) => plain(f.label) === plain(label[1]!));
    if (known !== undefined) {
      field = known;
      raw.set(known, trimmed.slice(label![0].length).trim());
    } else if (label !== null) {
      errors.push(`«${shorten(trimmed)}»: no la reconozco como un dato del formulario; escríbela en la línea que corresponda.`);
    } else if (field !== null) {
      raw.set(field, `${raw.get(field) ?? ""} ${trimmed}`.trim());
    }
  }
  const patch: Record<string, unknown> = {};
  for (const field of FIELDS) {
    const value = raw.get(field);
    if (value === undefined || value === "") continue;
    const stored = current[field.key];
    if (stored !== undefined && sameText(value, field.write(stored as never))) continue;
    const read = field.read(value);
    if (accept(field, read)) patch[field.key] = read;
    else errors.push(LABEL_ERROR(field, shorten(value)));
  }
  const injuries = injuriesText(raw.get(INJURIES_LABEL));
  return { patch: patch as Profile, errors, ...(injuries === undefined ? {} : { injuries }) };
}

/** Reads what the Mini App sends: the profile fields as stored. A bad client can send anything. */
export function parseProfileFormData(data: string): FormResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(data);
  } catch {
    parsed = null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    return { patch: {}, errors: ["El formulario no se ha podido leer; vuelve a enviarlo."] };
  }
  const input = parsed as Record<string, unknown>;
  const patch: Record<string, unknown> = {};
  const errors: string[] = [];
  for (const field of FIELDS) {
    if (!(field.key in input)) continue;
    const value = input[field.key];
    if (accept(field, value)) patch[field.key] = value;
    else errors.push(LABEL_ERROR(field, String(JSON.stringify(value)).slice(0, 40)));
  }
  const injuries = injuriesText(input.injuries);
  return { patch: patch as Profile, errors, ...(injuries === undefined ? {} : { injuries }) };
}

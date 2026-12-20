import { z } from "zod";
import { existingIsoDate } from "./dates.ts";
import {
  MOVEMENT_PATTERN_LABELS,
  MOVEMENT_PATTERNS,
  MUSCLE_GROUP_LABELS,
  MUSCLE_GROUPS,
  type Restriction,
} from "./training.ts";

/** What an injury rules out, from the closed lists, so the code can reject a routine that ignores it. */
export const restrictionsSchema = z
  .object({
    avoidPatterns: z.array(z.enum(MOVEMENT_PATTERNS)).max(MOVEMENT_PATTERNS.length).default([]),
    avoidMuscleGroups: z.array(z.enum(MUSCLE_GROUPS)).max(MUSCLE_GROUPS.length).default([]),
    /** Nuances the lists cannot express, in the user's words. */
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

/** An injury as the user tells it: the bot never diagnoses, it records. */
export const injuryInputSchema = z
  .object({
    zone: z.string().trim().min(1).max(60),
    description: z.string().trim().min(1).max(500),
    diagnosed: z.boolean(),
    /** The diagnosis the user was given, if any. */
    diagnosis: z.string().trim().min(1).max(200).optional(),
    restrictions: restrictionsSchema,
    startedOn: existingIsoDate.optional(),
  })
  .strict();
export type InjuryInput = z.infer<typeof injuryInputSchema>;

export type InjuryStatus = "active" | "resolved";

export type Injury = {
  id: number;
  zone: string;
  description: string;
  diagnosed: boolean;
  diagnosis: string | null;
  restrictions: Restriction;
  /** False until the user confirms them; they apply from the start all the same. */
  restrictionsConfirmed: boolean;
  status: InjuryStatus;
  startedOn: string | null;
  resolvedOn: string | null;
  createdAt: string;
  updatedAt: string;
};

/** «evitar: carga axial sobre la columna, golpeo; grupos: hombros. Matices: …», or «sin restricciones». */
export function describeRestrictions(restrictions: Restriction): string {
  const parts: string[] = [];
  if (restrictions.avoidPatterns.length > 0) {
    parts.push(`evitar: ${restrictions.avoidPatterns.map((p) => MOVEMENT_PATTERN_LABELS[p]).join(", ")}`);
  }
  if (restrictions.avoidMuscleGroups.length > 0) {
    parts.push(`grupos: ${restrictions.avoidMuscleGroups.map((g) => MUSCLE_GROUP_LABELS[g]).join(", ")}`);
  }
  const text = parts.length > 0 ? parts.join("; ") : "sin restricciones";
  return restrictions.notes === undefined || restrictions.notes === "" ? text : `${text}. Matices: ${restrictions.notes}`;
}

import { z } from "zod";

export const phaseSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    focus: z.string().trim().min(1).max(300),
    approxWeeks: z.number().int().min(1).max(104).optional(),
  })
  .strict();

/** The final goal split into phases; dietitian and trainer always plan for the active one. */
export const goalPhasesSchema = z
  .object({
    finalGoal: z.string().trim().min(1).max(500),
    phases: z.array(phaseSchema).min(1).max(6),
    activePhase: z.number().int().min(0).default(0),
  })
  .strict()
  .refine((value) => value.activePhase < value.phases.length, {
    message: "La fase activa no existe",
    path: ["activePhase"],
  });

export type GoalPhases = z.output<typeof goalPhasesSchema>;
export type GoalPhasesInput = z.input<typeof goalPhasesSchema>;
export type Phase = z.infer<typeof phaseSchema>;

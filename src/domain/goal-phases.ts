import { z } from "zod";

/** Energy balance of a phase; the dietitian turns it into a calorie target with the professional criteria. */
export const PHASE_ENERGY = ["deficit", "maintenance", "surplus"] as const;
export type PhaseEnergy = (typeof PHASE_ENERGY)[number];

/** Optional so that phases saved before the energy type existed still load. */
export const phaseSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    focus: z.string().trim().min(1).max(300),
    energy: z.enum(PHASE_ENERGY).optional(),
    approxWeeks: z.number().int().min(1).max(104).optional(),
  })
  .strict();

const withPhases = <P extends z.ZodType>(phase: P) =>
  z
    .object({
      finalGoal: z.string().trim().min(1).max(500),
      phases: z.array(phase).min(1).max(6),
      activePhase: z.number().int().min(0).default(0),
    })
    .strict()
    .refine((value) => value.activePhase < value.phases.length, {
      message: "La fase activa no existe",
      path: ["activePhase"],
    });

/** The final goal split into phases; dietitian and trainer always plan for the active one. */
export const goalPhasesSchema = withPhases(phaseSchema);

/** What set_goal_phases accepts: every new phase states its energy balance. */
export const newGoalPhasesSchema = withPhases(phaseSchema.required({ energy: true }));

export type GoalPhases = z.output<typeof goalPhasesSchema>;
export type GoalPhasesInput = z.input<typeof goalPhasesSchema>;
export type Phase = z.infer<typeof phaseSchema>;

import type { MuscleGroup } from "../domain/training.ts";

/**
 * A plain drawing of the body, front and back, where each muscle group is a shape that can be filled.
 * Our own figures, not photos: they work for any exercise of the catalog, also the ones the user adds,
 * and there is no license to mind. Coordinates in a 100 × 200 box; the left half is mirrored.
 */
export type BodySide = "front" | "back";
type Ellipse = { kind: "ellipse"; cx: number; cy: number; rx: number; ry: number };
type Limb = { kind: "limb"; x1: number; y1: number; x2: number; y2: number; width: number };
type Path = { kind: "path"; d: string };
export type BodyShape = Ellipse | Limb | Path;

const ellipse = (cx: number, cy: number, rx: number, ry: number): Ellipse => ({ kind: "ellipse", cx, cy, rx, ry });
const limb = (x1: number, y1: number, x2: number, y2: number, width: number): Limb => ({ kind: "limb", x1, y1, x2, y2, width });
const path = (d: string): Path => ({ kind: "path", d });

/** The same shape on both halves of the body. */
const both = (shape: Ellipse | Limb): BodyShape[] => [
  shape,
  shape.kind === "ellipse" ? { ...shape, cx: 100 - shape.cx } : { ...shape, x1: 100 - shape.x1, x2: 100 - shape.x2 },
];

/** The body under the muscles, the same from the front and from the back. */
export const SILHOUETTE: readonly BodyShape[] = [
  ellipse(50, 13, 8.5, 10.5),
  limb(50, 22, 50, 32, 9),
  path("M31 33 Q50 27 69 33 Q73 46 67 64 Q63 80 67 104 L33 104 Q37 80 33 64 Q27 46 31 33 Z"),
  ...both(limb(28, 40, 21, 70, 12)),
  ...both(limb(20, 73, 14, 101, 9)),
  ...both(limb(13, 107, 12.5, 110, 8)),
  ...both(limb(41, 107, 39, 145, 17)),
  ...both(limb(38.5, 150, 38, 184, 12)),
  ...both(limb(37.5, 191, 34, 193, 7)),
];

/** Where each group is seen. */
export const MUSCLE_SHAPES: Record<BodySide, Partial<Record<MuscleGroup, readonly BodyShape[]>>> = {
  front: {
    neck: [limb(50, 25, 50, 30, 7)],
    shoulders: both(ellipse(29.5, 39.5, 6.5, 6)),
    chest: both(ellipse(41.5, 46, 8, 6.5)),
    biceps: both(limb(25.8, 51, 22.6, 65, 7.5)),
    forearms: both(limb(19, 77, 15.5, 94, 6)),
    abs: [path("M44 57 Q50 54 56 57 L55 92 Q50 98 45 92 Z")],
    quads: both(limb(39.5, 113, 38.5, 141, 11)),
    adductors: both(limb(47, 108, 46.2, 124, 3.5)),
  },
  back: {
    neck: [limb(50, 25, 50, 30, 7)],
    shoulders: both(ellipse(29.5, 39.5, 6.5, 6)),
    back: [path("M37 36 Q50 32 63 36 Q66 50 61 66 L54 88 L46 88 L39 66 Q34 50 37 36 Z")],
    triceps: both(limb(25.8, 51, 22.6, 65, 7.5)),
    forearms: both(limb(19, 77, 15.5, 94, 6)),
    glutes: both(ellipse(42, 101, 7.5, 8)),
    hamstrings: both(limb(40, 117, 38.8, 141, 10.5)),
    calves: both(limb(38.5, 155, 38.2, 170, 8.5)),
  },
};

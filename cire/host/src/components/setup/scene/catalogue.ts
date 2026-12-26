/** What a month can put on the desk: the light through each kind of tree, and what has come down on the cloth. `scripts/setup-scene/bake.ts` draws them. */
export type Leaves = "bare" | "bud" | "young" | "full" | "turning" | "last" | "palm" | "bamboo";
/** A kind of thing that comes down on the cloth. */
export type Loose =
  | "blossom"
  | "crocus"
  | "rose"
  | "leaf"
  | "mango"
  | "bract"
  | "daisy"
  | "wheat"
  | "rosemary"
  | "eucalyptus"
  | "palm";
/** One piece: its shape's own dice, how it is turned, how far it curls and which of its colours it wears. */
export interface Piece {
  kind: Loose;
  seed: number;
  turn: number;
  /** Length in hundredths of the card's width. */
  long: number;
  shade: number;
  curl?: number;
  /** Seen from the side: 1 lies flat. */
  flat?: number;
}

/** The things one month leaves on the cloth. */
export type Scatter =
  | "eucalyptus"
  | "crocus"
  | "first blossom"
  | "blossom"
  | "late blossom"
  | "roses"
  | "daisies"
  | "wheat"
  | "first leaves"
  | "leaves"
  | "last leaves"
  | "rosemary"
  | "pink bracts"
  | "gold bracts"
  | "coral bracts"
  | "mixed bracts"
  | "warm roses"
  | "palm"
  | "palm and leaves"
  | "mango leaves"
  | "copper leaves";
/** A piece and where it lies, counted from the middle of the card in hundredths of its width. */
export interface Placed extends Piece {
  x: number;
  y: number;
  /** Past the card's right edge, where a wide window has its words. Only a phone shows it. */
  far?: boolean;
}
const of =
  (kind: Loose) =>
  (
    x: number,
    y: number,
    long: number,
    turn: number,
    shade = 0,
    seed = 1,
    curl = 1,
    flat = 0.9,
  ): Placed => ({ kind, x, y, long, turn, shade, seed, curl, flat });
const far = (p: Placed): Placed => ({ ...p, far: true });
const petal = of("blossom");
const crocus = of("crocus");
const rose = of("rose");
const leaf = of("leaf");
const bract = of("bract");
const mango = of("mango");
const daisy = of("daisy");
const wheat = of("wheat");
const rosemary = of("rosemary");
const eucalyptus = of("eucalyptus");
const palm = of("palm");
/** The card runs from -50 to 50 and from -40 to 32. Things fall in clusters with room between them, and some end up under it. */
export const SCATTERS = {
  eucalyptus: [eucalyptus(-47, -49, 50, -2.72, 0, 2), eucalyptus(6, 56, 36, 0.22, 0, 5)],
  crocus: [
    crocus(-61, -24, 13, 0.9, 0, 1, 0.8),
    crocus(-53, -47, 12, 2.7, 1, 2, 1.1),
    crocus(-41, -55, 13, 5.6, 0, 3, 0.9),
    crocus(27, -46, 13, 4.2, 1, 4, 1),
    crocus(-6, 47, 12, 0.4, 0, 6, 1.1),
    crocus(7, 57, 13, 2.3, 1, 7, 0.8),
    far(crocus(64, 6, 12, 1.9, 0, 8, 1)),
  ],
  "first blossom": [
    petal(-62, -30, 8.4, 0.7, 0, 1, 1.1, 0.86),
    petal(-54, -46, 7.6, 2.4, 2, 2, 0.8, 0.94),
    petal(-31, -42, 8, 5.2, 1, 3, 1, 0.9),
    petal(29, -51, 8.2, 4.4, 0, 4, 1.3, 0.74),
    petal(3, 46, 8, 5.5, 2, 8, 0.7, 0.96),
    petal(15, 60, 7.4, 1.6, 0, 6, 1, 0.9),
    far(petal(66, 8, 8, 3, 1, 7)),
  ],
  blossom: [
    petal(-64, -13, 7.6, 5.8, 1, 8, 1.1, 0.84),
    petal(-61, -37, 8.6, 0.5, 2, 1, 1, 0.9),
    petal(-56, -51, 7.8, 3.6, 0, 2, 1.4, 0.72),
    petal(-47, -44, 8.4, 1.9, 2, 3, 0.7, 0.96),
    petal(-39, -62, 8, 5, 1, 4, 1.2, 0.8),
    petal(-13, -51, 7.6, 2.7, 2, 5, 0.9, 0.92),
    petal(22, -42, 8.6, 0.9, 0, 6, 1.5, 0.76),
    petal(33, -57, 8, 4.1, 2, 7, 0.8, 0.94),
    petal(-13, 46, 8.6, 1.2, 0, 9, 1, 0.88),
    petal(2, 58, 7.8, 3.2, 2, 10, 1.3, 0.76),
    petal(10, 49, 8.4, 5.3, 2, 11, 0.8, 0.95),
    petal(-31, 63, 7.8, 0.2, 1, 12, 1, 0.9),
    far(petal(64, -24, 8, 2.1, 2, 13)),
    far(petal(72, 13, 8.4, 4.8, 0, 14)),
  ],
  "late blossom": [
    petal(-61, -20, 6.4, 1.1, 2, 12, 0.9, 0.92),
    petal(-52, -49, 6.2, 3.3, 2, 13, 1.2, 0.78),
    petal(26, -46, 6.4, 5.4, 2, 14, 0.8, 0.94),
    petal(-7, 65, 6, 2, 2, 16, 1, 0.9),
    petal(9, 50, 6.4, 0.3, 2, 15, 1.1, 0.84),
    far(petal(64, 2, 6.2, 4, 2, 17)),
  ],
  roses: [
    rose(-60, -27, 18, 0.5, 0, 1, 0.9, 0.94),
    rose(-46, -54, 15, 4.9, 2, 3, 1.1, 0.86),
    rose(34, -46, 17, 2.6, 0, 4, 1.1, 0.88),
    rose(-7, 49, 17, 5.6, 2, 6, 0.8, 0.95),
    rose(7, 57, 16, 1.4, 1, 2, 1, 0.86),
    rose(23, 53, 13, 3.4, 0, 8, 1.3, 0.76),
    far(rose(68, -4, 17, 3.6, 0, 5)),
  ],
  daisies: [
    daisy(-49, -50, 27, -2.45, 0, 3),
    daisy(-61, 3, 22, 1.95, 0, 5),
    daisy(1, 52, 27, 2.86, 0, 2),
    daisy(18, 58, 22, 0.42, 0, 7),
    far(daisy(66, -10, 24, -0.9, 0, 4)),
  ],
  wheat: [
    wheat(21, -49, 56, -1.16, 0, 3),
    wheat(32, -48, 58, -0.72, 0, 5),
    wheat(2, 55, 50, 3.3, 0, 8),
  ],
  "first leaves": [
    leaf(-60, -8, 18, 1.9, 3, 6, 1.1, 0.86),
    leaf(37, -46, 24, 2.5, 3, 4, 0.8, 0.94),
    leaf(1, 54, 21, 5.9, 0, 1, 1, 0.9),
    far(leaf(70, 6, 20, 0.8, 0, 2)),
  ],
  leaves: [
    leaf(-63, 13, 17, 1.9, 3, 5, 1.3, 0.8),
    leaf(-59, -33, 26, 0.85, 1, 2, 0.8, 0.95),
    leaf(-43, -57, 20, 3.9, 0, 6, 1, 0.88),
    leaf(24, -58, 19, 5.3, 2, 3, 1.2, 0.84),
    leaf(37, -46, 25, 2.75, 0, 1, 0.9, 0.92),
    leaf(-8, 51, 24, 5.7, 1, 7, 1, 0.9),
    leaf(13, 59, 20, 3.5, 2, 9, 0.8, 0.94),
    far(leaf(72, -8, 22, 4.5, 1, 4)),
  ],
  "last leaves": [
    leaf(-58, -34, 24, 0.6, 4, 5, 1.3, 0.88),
    leaf(36, -49, 21, 3.4, 2, 3, 1.4, 0.82),
    leaf(4, 54, 23, 2.72, 4, 8, 1.1, 0.9),
    far(leaf(69, 8, 20, 2.2, 2, 6)),
  ],
  rosemary: [rosemary(33, -50, 46, -0.62, 0, 3), rosemary(2, 54, 36, 3.28, 0, 6)],
  "pink bracts": [
    bract(-61, -27, 15, 0.5, 0, 3, 0.8, 0.94),
    bract(-51, -48, 13, 2.2, 0, 5, 1.1, 0.8),
    bract(-38, -57, 14, 4.1, 0, 4, 0.9, 0.9),
    bract(33, -45, 14, 3.7, 0, 7, 0.9, 0.9),
    bract(-5, 48, 14, 1.2, 0, 9, 0.8, 0.92),
    bract(9, 58, 15, 5.4, 0, 2, 1.1, 0.82),
    far(bract(66, -14, 14, 2.9, 0, 6, 1, 0.88)),
  ],
  "coral bracts": [
    bract(-63, 8, 14, 2.6, 1, 8, 1, 0.9),
    bract(-57, -41, 15, 5.1, 1, 1, 0.9, 0.92),
    bract(10, -50, 14, 0.9, 1, 6, 1.1, 0.84),
    bract(24, -45, 15, 2.9, 2, 3, 0.8, 0.94),
    bract(3, 51, 15, 4.4, 1, 5, 0.9, 0.9),
    bract(-10, 62, 13, 0.3, 2, 7, 1.2, 0.78),
    far(bract(65, 6, 14, 1.6, 1, 4)),
  ],
  "gold bracts": [
    bract(-60, -18, 14, 1.3, 2, 4, 1, 0.9),
    bract(-47, -53, 15, 3.4, 2, 9, 0.8, 0.95),
    bract(-35, -46, 13, 5.7, 2, 2, 1.2, 0.8),
    bract(39, -48, 14, 0.4, 2, 6, 0.9, 0.9),
    bract(-8, 53, 15, 2.5, 2, 3, 0.9, 0.92),
    bract(18, 60, 13, 4.9, 2, 8, 1.1, 0.84),
    far(bract(67, -6, 14, 3.6, 2, 1)),
  ],
  "mixed bracts": [
    bract(-60, -34, 15, 4.6, 0, 2, 0.9, 0.92),
    bract(-50, -51, 14, 0.8, 2, 7, 1, 0.88),
    bract(19, -46, 15, 5.3, 0, 8, 0.9, 0.92),
    bract(35, -55, 13, 2, 2, 1, 1.2, 0.8),
    bract(-9, 47, 13, 3.3, 2, 5, 1, 0.9),
    bract(6, 55, 15, 1, 0, 4, 0.8, 0.94),
    far(bract(66, 2, 14, 5, 0, 3)),
  ],
  "warm roses": [
    rose(-60, -22, 17, 1.1, 2, 5, 0.9, 0.94),
    rose(-50, -50, 16, 3.3, 0, 9, 1, 0.9),
    rose(-35, -55, 14, 5.5, 2, 7, 1.2, 0.8),
    rose(36, -46, 17, 4.1, 2, 3, 0.9, 0.92),
    rose(-4, 51, 17, 0.3, 0, 4, 0.9, 0.92),
    rose(14, 58, 15, 2.2, 2, 1, 1.1, 0.84),
    far(rose(68, 4, 16, 5.1, 2, 2)),
  ],
  palm: [palm(-51, -45, 54, -2.5, 0, 2), palm(15, 58, 42, 0.3, 0, 5)],
  "palm and leaves": [
    palm(34, -47, 50, -0.72, 0, 7),
    mango(-60, -24, 26, 2.2, 0, 3, 0.9, 0.94),
    mango(-2, 55, 28, 3.4, 1, 5, 1, 0.9),
  ],
  "mango leaves": [
    mango(-56, -39, 31, 3.7, 0, 1, 0.8, 0.96),
    mango(-37, -52, 29, 4.5, 1, 4, 1, 0.9),
    mango(38, -49, 28, 5.4, 0, 2, 0.9, 0.94),
    mango(1, 51, 30, 0.35, 0, 6, 0.9, 0.94),
    mango(9, 62, 26, 3.05, 1, 8, 1.1, 0.86),
    far(mango(70, -4, 28, 1.9, 0, 7)),
  ],
  "copper leaves": [
    mango(-60, -28, 29, 4.1, 2, 2, 0.9, 0.94),
    mango(24, -51, 30, 5.7, 0, 3, 0.8, 0.95),
    mango(37, -45, 27, 5.0, 2, 5, 1.1, 0.88),
    mango(2, 54, 31, 2.8, 0, 9, 0.9, 0.93),
    mango(-15, 62, 23, 0.5, 2, 1, 1, 0.9),
    far(mango(70, 6, 26, 1.2, 2, 4)),
  ],
} satisfies Record<Scatter, readonly Placed[]>;

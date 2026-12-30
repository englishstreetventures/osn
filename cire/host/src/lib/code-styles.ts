import type { CodeStyle } from "./wedding-summary";

/** What a code style is called, and what its codes are like. */
export interface CodeStyleWords {
  readonly value: CodeStyle;
  readonly label: string;
  readonly hint: string;
  /** The one Cire recommends, where a style is being chosen. */
  readonly recommended?: true;
}

/** The two styles a household code comes in, the recommended one first. */
export const CODE_STYLES: readonly CodeStyleWords[] = [
  {
    value: "secure",
    label: "Secure",
    hint: "Longer codes that are harder to guess.",
    recommended: true,
  },
  {
    value: "simple",
    label: "Simple",
    hint: "Shorter, friendlier codes — easy to read aloud or type.",
  },
];

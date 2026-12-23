import type { JSX } from "@solidjs/web";

/** How one invite frame shapes the builder's miniature of the guest page. */
export interface FramePreview {
  readonly hero: {
    /** The hero's box: where the title block sits in it. */
    readonly box: string;
    /** The title block, which the two backdrop sliders paint. */
    readonly panel: string;
    /** How the title's lines align. */
    readonly title: string;
    /** What the frame draws over the photo and behind the title. */
    readonly ornament?: () => JSX.Element;
  };
  /** How section copy (eyebrow, heading, body) aligns. */
  readonly copy: string;
  /** The code-entry section as an inset card. Without it, a full-width band. */
  readonly welcome?: {
    readonly card: string;
    readonly style: (surface: string) => JSX.CSSProperties;
  };
  /** Whether a full-width hairline closes the events header. */
  readonly eventsRule: boolean;
}

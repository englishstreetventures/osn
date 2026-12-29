interface GlyphProps {
  class?: string;
  "aria-hidden"?: "true";
}

const solid = (flap: string, body: string) => (props: GlyphProps) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    viewBox="0 0 24 24"
    fill="currentColor"
    stroke="currentColor"
    stroke-width="1"
    stroke-linejoin="round"
    aria-hidden={props["aria-hidden"]}
    class={props.class}
  >
    <path d={flap} />
    <path d={body} />
  </svg>
);

/**
 * A closed envelope: an invite that was sent. Solid, because an outline this
 * small fills in, and in two pieces with a gap between them, so the flap still
 * shows in a forced-colours theme.
 */
export const SentGlyph = solid("M2.5 5h19L12 11.8z", "M2.5 9.2 12 16.2l9.5-7V19h-19z");

/** The same envelope open: an invite a guest has opened. */
export const OpenedGlyph = solid(
  "M2.5 9.8 12 3.4l9.5 6.4L12 15.3z",
  "M2.5 13.6 12 19.6l9.5-6v7h-19z",
);

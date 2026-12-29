import type { Glyph } from "./StatusMark";

const envelope =
  (flap: string, body: string): Glyph =>
  (props) => (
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
 * shows in a forced-colours theme. It keeps its own 1-unit stroke, whatever
 * `strokeWidth` it is given, so the gap stays open at 10px.
 */
export const SentGlyph = envelope("M2.5 5h19L12 11.8z", "M2.5 9.2 12 16.2l9.5-7V19h-19z");

/** The same envelope open: an invite a guest has opened. */
export const OpenedGlyph = envelope(
  "M2.5 9.4 12 3.4l9.5 6L12 14.4z",
  "M2.5 12.7 12 18.2l9.5-5.5v7.9h-19z",
);

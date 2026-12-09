const BOX =
  "base:-ml-1 base:flex base:shrink-0 base:items-center base:gap-2 base:rounded-ui-sm " +
  "base:px-1.5 base:py-1.5";

const CONTROL =
  "base:hover:bg-ui-surface/60 " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
  "base:transition-[background-color] base:duration-(--dur-fast,100ms) " +
  "base:ease-(--ease-out) base:motion-reduce:transition-none";

function Glyphs() {
  return (
    <>
      <span aria-hidden="true" class="base:text-ui-accent-ink base:text-ui-sm base:leading-none">
        ✦
      </span>
      <span
        aria-hidden="true"
        class="base:font-ui-display base:text-ui-ink base:text-ui-md base:tracking-ui-wide base:leading-ui-none base:font-light"
      >
        Cire
      </span>
    </>
  );
}

/** The button's accessible name: the visible word first, then where it goes. */
export type WordmarkLabel = `Cire — ${string}`;

export default function Wordmark(props: { label: WordmarkLabel; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={() => props.onClick()}
      class={`${BOX} ${CONTROL}`}
    >
      <Glyphs />
    </button>
  );
}

export function WordmarkPlaceholder() {
  return (
    <span aria-hidden="true" class={BOX}>
      <Glyphs />
    </span>
  );
}

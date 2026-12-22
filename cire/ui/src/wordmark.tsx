import lockup from "./brand/lockup.svg?raw";
import monogram from "./brand/monogram.svg?raw";

const BOX =
  "base:-ml-1 base:flex base:shrink-0 base:items-center base:gap-1.25 base:rounded-ui-sm " +
  "base:px-1.5 base:py-0.5";

const CONTROL =
  "base:hover:bg-ui-surface/60 " +
  "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus " +
  "base:transition-[background-color] base:duration-(--dur-fast,100ms) " +
  "base:ease-(--ease-out) base:motion-reduce:transition-none";

const MARK = "base:text-ui-ink base:shrink-0 base:*:w-auto base:*:overflow-visible";

function Marks() {
  return (
    <>
      <span aria-hidden="true" class={`${MARK} base:*:h-10`} innerHTML={monogram} />
      <span
        aria-hidden="true"
        class={`${MARK} base:hidden base:*:h-6 base:@2xl/frame:block`}
        innerHTML={lockup}
      />
    </>
  );
}

/** The button's accessible name: the brand's first word, then where it goes. */
export type WordmarkLabel = `Cire — ${string}`;

export default function Wordmark(props: { label: WordmarkLabel; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label={props.label}
      onClick={() => props.onClick()}
      class={`${BOX} ${CONTROL}`}
    >
      <Marks />
    </button>
  );
}

export function WordmarkPlaceholder() {
  return (
    <span aria-hidden="true" class={BOX}>
      <Marks />
    </span>
  );
}

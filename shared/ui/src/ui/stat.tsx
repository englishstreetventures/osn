import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/** The figure's step: `md` for a stat among others, `lg` for the one a page leads with. */
const FIGURE_SIZE = {
  md: "base:text-ui-xl",
  lg: "base:text-ui-2xl",
} satisfies Readonly<Record<"md" | "lg", string>>;

/**
 * One figure, said loudly: 84 guests, 12 days, $4,200 left.
 *
 * The figure is the working face (`--ui-font-body`), light, in tabular
 * numerals, never the display face: a display serif's old-style numerals set
 * 0 at x-height, where it reads as the letter O, and drop a 3 below the line.
 * `tabular-nums` is what keeps a counting number from shuffling its own width
 * as it ticks — a figure that reflows while it updates reads as broken rather
 * than as live.
 *
 * The label sits below the figure, not above it. Someone scanning a grid of
 * these reads the numbers first and looks for the word only when one of them is
 * surprising.
 */
export function Stat(props: {
  /** Already formatted — this component knows nothing about money or dates. */
  value: JSX.Element;
  label: string;
  /** A trailing note: "of 120", "since Tuesday". */
  hint?: string;
  /** `md` (the default) or `lg`, for the figure a page leads with. */
  size?: keyof typeof FIGURE_SIZE;
}) {
  return (
    <div class="base:flex base:flex-col base:gap-1">
      <p
        class={`base:font-ui-body ${FIGURE_SIZE[props.size ?? "md"]} base:font-light base:leading-ui-none base:tabular-nums base:text-ui-accent-ink`}
      >
        {props.value}
      </p>
      <p class="base:font-ui-body base:text-ui-base base:text-ui-ink">{props.label}</p>
      <Show when={props.hint}>
        <p class="base:font-ui-body base:text-ui-xs base:text-ui-ink-secondary">{props.hint}</p>
      </Show>
    </div>
  );
}

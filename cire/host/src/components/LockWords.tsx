import type { SafeProps } from "@shared/ui/ui/props";
import type { JSX } from "@solidjs/web";

const TITLE = "font-display text-text text-ui-md leading-ui-tight font-light";

/** The name of what a plan locks, in the small card that offers it. */
export function LockTitle(props: SafeProps<"p">) {
  return <p {...props} class={TITLE} />;
}

/** {@link LockTitle} where the card sits in a page, so the outline reads it. */
export function LockHeading(props: { children: JSX.Element }) {
  return <h3 class={TITLE}>{props.children}</h3>;
}

/** The sentence under it: what the plan gives. */
export function LockBlurb(props: SafeProps<"p">) {
  return <p {...props} class="text-text-muted text-ui-sm leading-ui-snug" />;
}

import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

/**
 * Whether a vendor is free on a day: a filled disc with a glyph, then a word
 * in tiny caps, the host portal's status mark (`cire/host/DESIGN.md` §Status
 * marks). The glyph and the word each say the state, so colour never says it
 * alone. In a box too narrow for both, the word stands under its disc, whole.
 *
 * Five states. Couples see three of them, `available`, `tentative` and
 * `unavailable`; a vendor marks four, where `booked` and `blocked` are the two
 * that couples read as `unavailable`.
 *
 * | Status | Disc | Glyph |
 * |---|---|---|
 * | `available` | solid gold | a tick |
 * | `tentative` | gold tint | a question mark |
 * | `unavailable` | deep red | a cross |
 * | `booked` | deep red | a bookmark |
 * | `blocked` | none, a ring | a bar |
 *
 * The discs take the portals' `--status-*` tokens and fall back to the `ui-*`
 * contract where an app sets none, as the lab does.
 *
 * Its own module, apart from `availability-calendar`, so a page that draws a
 * mark alone does not load the calendar.
 */
export type AvailabilityStatus = "available" | "tentative" | "unavailable" | "booked" | "blocked";

/** Each status as people read it. */
export const AVAILABILITY_WORD = {
  available: "Available",
  tentative: "Tentative",
  unavailable: "Unavailable",
  booked: "Booked",
  blocked: "Blocked",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const YES = "base:bg-[color:var(--status-yes,var(--ui-accent))] base:text-ui-on-accent";
const NO =
  "base:bg-[color:var(--status-no,var(--ui-danger))] base:text-[color:var(--status-no-ink,var(--ui-on-danger))]";
const MAYBE =
  "base:bg-[color:var(--status-maybe,var(--ui-accent-soft))] base:text-[color:var(--status-maybe-ink,var(--ui-ink))]";
const RING = "base:border-2 base:border-ui-ink-secondary base:text-ui-ink-secondary";

const DISC = {
  available: YES,
  tentative: MAYBE,
  unavailable: NO,
  booked: NO,
  blocked: RING,
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const WORD_INK = {
  available: "base:text-ui-accent-ink",
  tentative: "base:text-ui-ink-secondary",
  unavailable: "base:text-ui-danger",
  booked: "base:text-ui-danger",
  blocked: "base:text-ui-ink-secondary",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const GLYPH = {
  available: "M20 6 9 17l-5-5",
  tentative: "M8.5 10.4a3.5 3.5 0 1 1 5.3 3c-1.1.6-1.8 1.4-1.8 2.6M12 19.9h.01",
  unavailable: "M18 6 6 18M6 6l12 12",
  booked: "M7 4.6h10v16l-5-4-5 4z",
  blocked: "M5 12h14",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

export interface AvailabilityDiscProps {
  /** The state, or `null` for a day with no mark: an empty ring. */
  status: AvailabilityStatus | null;
  class?: string;
}

/** The disc alone, for a place that says the word elsewhere. Hidden from a screen reader. */
export function AvailabilityDisc(props: AvailabilityDiscProps): JSX.Element {
  return (
    <span
      data-status-dot
      data-skeleton="block"
      aria-hidden="true"
      class={`base:inline-flex base:size-4 base:shrink-0 base:items-center base:justify-center base:rounded-full base:forced-colors:border ${
        props.status === null ? RING : DISC[props.status]
      }${props.class ? ` ${props.class}` : ""}`}
    >
      <Show when={props.status}>
        {(status) => (
          <svg
            viewBox="0 0 24 24"
            fill={status() === "booked" ? "currentColor" : "none"}
            stroke="currentColor"
            stroke-width={status() === "blocked" ? 4 : 3}
            stroke-linecap="round"
            stroke-linejoin="round"
            class="base:size-2.5"
          >
            <path d={GLYPH[status()]} />
          </svg>
        )}
      </Show>
    </span>
  );
}

export interface AvailabilityMarkProps {
  status: AvailabilityStatus;
  class?: string;
}

export default function AvailabilityMark(props: AvailabilityMarkProps): JSX.Element {
  return (
    <span
      data-status={props.status}
      class={`base:inline-flex base:shrink-0 base:flex-wrap base:items-center base:gap-1.5 base:whitespace-nowrap${
        props.class ? ` ${props.class}` : ""
      }`}
    >
      <AvailabilityDisc status={props.status} />
      <span
        data-status-label
        class={`base:font-ui-body base:text-ui-xs base:tracking-ui-wider base:leading-none base:font-medium base:uppercase ${WORD_INK[props.status]}`}
      >
        {AVAILABILITY_WORD[props.status]}
      </span>
    </span>
  );
}

import type { JSX } from "@solidjs/web";
import { Show } from "solid-js";

import { MARK_EDGE, QUESTION_PATH, TICK_PATH } from "./lib/status-mark";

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
 * | `tentative` | bronze | a question mark |
 * | `unavailable` | deep red | a cross |
 * | `booked` | deep red | a bookmark |
 * | `blocked` | none, a ring | a bar |
 *
 * `AvailabilityDisc` with `status={null}`, the vendor's Clear pick, is an empty
 * ring in `--ui-ink-tertiary`, the host portal's ring for a guest with no
 * reply; a calendar day with no mark draws no disc. A blocked day's ring and
 * bar take `--ui-ink-secondary`, since the bar is a glyph.
 *
 * A filled disc has the reply circles' thin edge (`lib/status-mark`). The discs
 * take the portals' `--status-*` tokens and fall back to the `ui-*` contract
 * where an app sets none, as the lab does.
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

const FILLED = `base:bg-[color:var(--mark)] ${MARK_EDGE}`;
const YES = `base:[--mark:var(--status-yes,var(--ui-accent))] base:text-ui-on-accent ${FILLED}`;
const NO = `base:[--mark:var(--status-no,var(--ui-danger))] base:text-[color:var(--status-no-ink,var(--ui-on-danger))] ${FILLED}`;
const MAYBE = `base:[--mark:var(--status-maybe,var(--ui-accent-soft))] base:text-[color:var(--status-maybe-ink,var(--ui-ink))] ${FILLED}`;
const EMPTY_RING = "base:border-2 base:border-ui-ink-tertiary";
const BARRED_RING = "base:border-2 base:border-ui-ink-secondary base:text-ui-ink-secondary";

const DISC = {
  available: YES,
  tentative: MAYBE,
  unavailable: NO,
  booked: NO,
  blocked: BARRED_RING,
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const WORD_INK = {
  available: "base:text-ui-accent-ink",
  tentative: "base:text-ui-ink-secondary",
  unavailable: "base:text-ui-danger",
  booked: "base:text-ui-danger",
  blocked: "base:text-ui-ink-secondary",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

const GLYPH = {
  available: TICK_PATH,
  tentative: QUESTION_PATH,
  unavailable: "M18 6 6 18M6 6l12 12",
  booked: "M7 4h10v16l-5-4-5 4z",
  blocked: "M5 12h14",
} as const satisfies Readonly<Record<AvailabilityStatus, string>>;

export interface AvailabilityDiscProps {
  /** The state, or `null` for no mark, as on the vendor's Clear pick: an empty ring. */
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
      class={`base:inline-flex base:size-4 base:shrink-0 base:items-center base:justify-center base:rounded-full ${
        props.status === null ? EMPTY_RING : DISC[props.status]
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

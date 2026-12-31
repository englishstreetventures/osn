import type { JSX } from "@solidjs/web";
import type { ParentProps } from "solid-js";

import { cardClass } from "../card";
import LateIn from "../late-in";
import SkeletonOutline from "../skeleton-outline";

const LEAD = "base:font-ui-body base:text-ui-base base:leading-ui-snug base:font-medium";
const REST = "base:font-ui-body base:text-ui-sm base:leading-ui-snug";

function Chip() {
  return (
    <span data-skeleton="block" class="base:h-5 base:w-18 base:shrink-0 base:rounded-full">
      {" "}
    </span>
  );
}

function Row() {
  return (
    <li class={`${cardClass({ padding: "sm" })} gap-1.5`}>
      <span class="base:flex base:items-start base:justify-between base:gap-x-3">
        <span class={LEAD}>Guests</span>
        <Chip />
      </span>
      <span class={REST}>Linden and Ash</span>
      <span class="base:ml-auto base:font-ui-body base:text-ui-xs">12 October</span>
    </li>
  );
}

/**
 * Something of Help on its way: its outline, unseen for the first 300ms
 * (`LateIn`). `says` is the status a screen reader finds; no word of it is
 * drawn.
 */
export function HelpWait(props: ParentProps<{ says: string }>): JSX.Element {
  return (
    <div>
      <output class="base:sr-only">{props.says}</output>
      <div aria-busy="true">
        <LateIn>
          <SkeletonOutline>{props.children}</SkeletonOutline>
        </LateIn>
      </div>
    </div>
  );
}

/**
 * The Help page before its code has arrived, for a {@link HelpWait}: its
 * heading over three rows, or `one` request on its card. Drawn from here and
 * not from the page, so that waiting for its chunk never needs the chunk.
 */
export function HelpOutline(props: { one?: boolean }): JSX.Element {
  return (
    <div class="base:flex base:w-full base:max-w-3xl base:flex-col base:gap-6">
      {props.one ? (
        <>
          <span class={`base:self-start ${REST}`}>All requests</span>
          <div class={cardClass({ padding: "lg" })}>
            <span class="base:flex base:items-start base:justify-between base:gap-x-3">
              <span class="base:font-ui-display base:text-ui-lg base:leading-ui-tight">Guests</span>
              <Chip />
            </span>
            <span class={REST}>Linden and Ash</span>
            <span class={`base:mt-4 ${LEAD}`}>A line of what was asked, about this long.</span>
            <span class={LEAD}>And one of the answer.</span>
          </div>
        </>
      ) : (
        <>
          <div class="base:flex base:flex-wrap base:items-end base:justify-between base:gap-x-6 base:gap-y-4">
            <div class="base:flex base:min-w-0 base:flex-1 base:basis-60 base:flex-col base:gap-1.5">
              <p class="base:font-ui-display base:text-ui-lg base:leading-ui-tight">Help</p>
              <p class="base:max-w-prose base:font-ui-body base:text-ui-base base:leading-ui-normal">
                Your requests, and our answers. Only you can see them.
              </p>
            </div>
            <div data-skeleton="block" class="base:h-9 base:w-28 base:rounded-full" />
          </div>
          <ul class="base:flex base:list-none base:flex-col base:gap-2 base:p-0">
            <Row />
            <Row />
            <Row />
          </ul>
        </>
      )}
    </div>
  );
}

/** `HelpForm` before its code has arrived, for a {@link HelpWait}. */
export function HelpFormOutline(): JSX.Element {
  return (
    <div class="base:flex base:flex-col base:gap-5">
      <div class="base:flex base:flex-col base:gap-2">
        <span class={REST}>How can we help?</span>
        <div data-skeleton="block" class="base:h-32 base:rounded-ui-sm" />
      </div>
      <div class="base:flex base:flex-col base:gap-2">
        <span class={REST}>Your email address</span>
        <div data-skeleton="block" class="base:h-11 base:rounded-ui-sm" />
        <span class={REST}>We'll email you when there's an answer.</span>
      </div>
      <div data-skeleton="block" class="base:h-10 base:w-20 base:rounded-full" />
    </div>
  );
}

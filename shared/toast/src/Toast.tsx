import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";

import { DEFAULT_DURATION, dismiss, pause, scheduleDismiss } from "./store";
import type { Toast as ToastModel } from "./types";

/*
 * Path data for the triangle, the cross and the info mark: Lucide, ISC
 * License, Copyright (c) 2026 Lucide Icons and Contributors. Permission to
 * use, copy, modify, and/or distribute this software for any purpose with or
 * without fee is hereby granted, provided that the above copyright notice and
 * this permission notice appear in all copies.
 */

/** The disc every tone but warning stands on; its 2-unit stroke takes it to 11. */
const DISC = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Z";
/** Lucide's `triangle-alert` outline, filled. */
const TRIANGLE = "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3";

/**
 * A filled ground — a disc, or warning's triangle — in the tone's accent, with
 * the tone's mark cut out of it.
 *
 * The cut is a hole, made with a mask, not a stroke painted in the surface's
 * colour: whatever the toast paints behind it shows through, so no app has to
 * keep a second copy of its surface in step. Each mask needs an id of its own,
 * since two toasts can be up at once. `ink` lays the mark over the hole a
 * second time, transparent unless the app paints it
 * (`--toast-mark-warn-ink`), for a ground too light for the surface to read
 * on: warning's amber, in a light theme.
 */
function CutMark(props: { ground: string; cut: string; ink?: boolean }) {
  const id = `ui-toast-cut-${createUniqueId()}`;
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1.15em"
      height="1.15em"
      aria-hidden="true"
      class="ui-toast__mark"
    >
      <mask id={id} maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <path d={props.ground} fill="#fff" stroke="#fff" stroke-width="2" stroke-linejoin="round" />
        <path
          d={props.cut}
          fill="none"
          stroke="#000"
          stroke-width="2.25"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </mask>
      <path
        class="ui-toast__mark-ground"
        d={props.ground}
        mask={`url(#${id})`}
        fill="currentColor"
        stroke="currentColor"
        stroke-width="2"
        stroke-linejoin="round"
      />
      <Show when={props.ink}>
        <path
          class="ui-toast__mark-ink"
          d={props.cut}
          fill="none"
          stroke-width="2.25"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
      </Show>
    </svg>
  );
}

/** A faint ring with an arc turning on it, about the mark's own centre. */
function Spinner() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1.15em"
      height="1.15em"
      fill="none"
      stroke="currentColor"
      stroke-width="3"
      stroke-linecap="round"
      aria-hidden="true"
      class="ui-toast__mark ui-toast__spinner"
    >
      <circle cx="12" cy="12" r="9.5" opacity="0.25" />
      <path d="M21.5 12a9.5 9.5 0 0 0-9.5-9.5" />
    </svg>
  );
}

interface Mark {
  /** Seen, never read. Built per toast, so each mask gets its own id. */
  glyph: () => JSX.Element;
  /** Read, never seen. */
  word: string;
}

/**
 * Tone marks, following `@shared/ui`'s `Notice`: a differently-SHAPED
 * mark per tone rather than three colours of one shape. Tone carried by hue
 * alone puts "saved" and "failed to save" in the same rectangle, and
 * error/warning is exactly the pair red-green colour blindness collapses —
 * which is why warning alone stands on a triangle, not a disc.
 *
 * The mark is `aria-hidden` and a word is read in its place — a drawn cross is
 * not a thing to hear.
 */
const MARK = {
  success: { glyph: () => <CutMark ground={DISC} cut="m7.5 12.5 3 3 6-6" />, word: "Success" },
  error: { glyph: () => <CutMark ground={DISC} cut="m15 9-6 6M9 9l6 6" />, word: "Error" },
  warning: {
    glyph: () => <CutMark ground={TRIANGLE} cut="M12 9.5v4M12 17.25h.01" ink />,
    word: "Warning",
  },
  info: { glyph: () => <CutMark ground={DISC} cut="M12 16.5v-5M12 7.5h.01" />, word: "Note" },
  loading: { glyph: Spinner, word: "Working" },
} satisfies Readonly<Record<ToastModel["tone"], Mark>>;

/** Lucide's `x`, at the toast's text size. */
function Cross() {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      width="1em"
      height="1em"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function ToastItem(props: { toast: ToastModel; class?: string }) {
  /**
   * Resume the dwell after a pause. NOT the clock's owner — `upsert` starts it,
   * and this only ever restarts one it stopped.
   *
   * That split is deliberate. The first cut had the item own the clock via a
   * `createEffect`, which looked like it restarted on a tone change but did
   * not: `props.toast` is a plain object, so those reads track nothing. It
   * worked only because an update replaces the toast object and `<For>`
   * remounts the row — a mechanism nobody would know not to optimise away.
   */
  const resumeClock = () =>
    scheduleDismiss(props.toast.id, props.toast.duration ?? DEFAULT_DURATION);

  return (
    <div
      class={`ui-toast ui-toast--${props.toast.tone}${props.class ? ` ${props.class}` : ""}${
        props.toast.class ? ` ${props.toast.class}` : ""
      }${props.toast.dismissing ? " ui-toast--leaving" : ""}`}
      // An error interrupts (`assertive`): the thing the user just did did not
      // happen. Everything else waits its turn.
      role={props.toast.tone === "error" ? "alert" : "status"}
      aria-live={props.toast.politeness ?? (props.toast.tone === "error" ? "assertive" : "polite")}
      data-tone={props.toast.tone}
      // The id `toast()` returned, so the caller can find the toast it raised —
      // to move focus to its action, say.
      data-toast-id={props.toast.id}
      // Pause while the pointer is on it or focus is inside — a toast that
      // expires mid-sentence is a toast nobody finished reading.
      onMouseEnter={() => pause(props.toast.id)}
      onMouseLeave={resumeClock}
      onFocusIn={() => pause(props.toast.id)}
      onFocusOut={resumeClock}
    >
      <span aria-hidden="true" class="ui-toast__glyph">
        {MARK[props.toast.tone].glyph()}
      </span>
      <span class="ui-toast__sr">{MARK[props.toast.tone].word}: </span>
      {/*
        The message lives in its OWN element whose `textContent` is EXACTLY the
        message, with the glyph and the screen-reader word as SIBLINGS outside
        it. `cire/invites`'s browser test finds a toast with
        `[...querySelectorAll("div")].find(d => d.textContent === message)` —
        folding the tone word in here would break that lookup, and with it the
        z-index regression guard that assertion protects.
      */}
      <div class="ui-toast__message">{props.toast.message}</div>
      <Show when={props.toast.action}>
        {(action) => (
          <button
            type="button"
            class="ui-toast__action"
            aria-label={action().ariaLabel}
            onClick={() => {
              action().onClick();
              dismiss(props.toast.id);
            }}
          >
            {action().label}
          </button>
        )}
      </Show>
      <Show when={props.toast.dismissible}>
        <button
          type="button"
          class="ui-toast__close"
          aria-label="Dismiss notification"
          onClick={() => dismiss(props.toast.id)}
        >
          <Cross />
        </button>
      </Show>
    </div>
  );
}

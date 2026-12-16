import type { JSX } from "@solidjs/web";
import { createUniqueId, Show } from "solid-js";

import { DEFAULT_DURATION, dismiss, pause, scheduleDismiss } from "./store";
import type { Toast as ToastModel } from "./types";

const DISC = "M12 2a10 10 0 1 0 0 20a10 10 0 1 0 0-20Z";
const TRIANGLE = "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3";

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
  glyph: () => JSX.Element;
  word: string;
}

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
  const resumeClock = () =>
    scheduleDismiss(props.toast.id, props.toast.duration ?? DEFAULT_DURATION);

  return (
    <div
      class={`ui-toast ui-toast--${props.toast.tone}${props.class ? ` ${props.class}` : ""}${
        props.toast.class ? ` ${props.toast.class}` : ""
      }${props.toast.dismissing ? " ui-toast--leaving" : ""}`}
      role={props.toast.tone === "error" ? "alert" : "status"}
      aria-live={props.toast.politeness ?? (props.toast.tone === "error" ? "assertive" : "polite")}
      data-tone={props.toast.tone}
      data-toast-id={props.toast.id}
      onMouseEnter={() => pause(props.toast.id)}
      onMouseLeave={resumeClock}
      onFocusIn={() => pause(props.toast.id)}
      onFocusOut={resumeClock}
    >
      <span aria-hidden="true" class="ui-toast__glyph">
        {MARK[props.toast.tone].glyph()}
      </span>
      <span class="ui-toast__sr">{MARK[props.toast.tone].word}: </span>
      <div class="ui-toast__message">{props.toast.message}</div>
      <Show when={props.toast.action}>
        {(action) => (
          // oxlint-disable-next-line house/no-control-in-live-region -- the toaster is in every Dialog's persistentElements (dialog.tsx), so it stays operable behind an open dialog wherever its role sits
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
        {/* oxlint-disable-next-line house/no-control-in-live-region -- the toaster is in every Dialog's persistentElements (dialog.tsx), so it stays operable behind an open dialog wherever its role sits */}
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

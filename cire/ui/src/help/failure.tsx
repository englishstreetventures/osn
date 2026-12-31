import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";

import { proseLinkClass } from "../button";

/** The house focus ring, for a line of words focus is put on. */
export const LINE_RING =
  "base:focus-visible:outline-2 base:focus-visible:outline-solid base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus";

const NOT_SENT = "We couldn't send this. Your message is still here.";
const NOT_CLOSED = "We couldn't close this.";

const SENDING = {
  failed: { tone: "danger", why: "" },
  signed_out: {
    tone: "danger",
    why: " You're signed out: copy your message, then sign in again.",
  },
  off: { tone: "danger", why: " Help is closed for now." },
  too_many: { tone: "warn", why: " You've sent as many messages as you can today." },
  ticket_full: { tone: "warn", why: " This request is full, so start a new one with it." },
} as const;

const CLOSING = {
  failed: " Try again in a moment.",
  signed_out: " You're signed out, so sign in again first.",
  off: " Help is closed for now.",
} as const;

/** Why a message did not go. */
export type SendFailure = keyof typeof SENDING;

/** Why a request did not close. */
export type CloseFailure = keyof typeof CLOSING;

/** What a caller's handler answers, with a throw or a rejection read as `failed`. */
export async function attempt<Outcome>(
  call: () => Promise<Outcome>,
): Promise<Outcome | { readonly ok: false; readonly reason: "failed" }> {
  try {
    return await call();
  } catch {
    return { ok: false, reason: "failed" };
  }
}

/** The way round Help: the support address, which each failure ends on. */
export function WriteToUs(props: { supportEmail: string }): JSX.Element {
  return (
    <>
      You can also write to{" "}
      <a href={`mailto:${props.supportEmail}`} class={`${proseLinkClass()} base:wrap-anywhere`}>
        {props.supportEmail}
      </a>
      .
    </>
  );
}

/**
 * The line a failure leaves: what did not happen, why, and the support address.
 * The words are an alert and the box takes focus from its caller, so the
 * address is the next stop from it. Drawn afresh for each failure, so one that
 * comes twice is read out twice.
 */
export function FailureLine(
  props: { supportEmail: string; ref: (line: HTMLDivElement) => void } & (
    | { sending: SendFailure; closing?: never }
    | { closing: CloseFailure; sending?: never }
  ),
): JSX.Element {
  const tone = () => (props.sending ? SENDING[props.sending].tone : "danger");
  const words = () =>
    props.sending
      ? `${NOT_SENT}${SENDING[props.sending].why}`
      : `${NOT_CLOSED}${CLOSING[props.closing ?? "failed"]}`;
  return (
    <div ref={props.ref} tabindex="-1" class={`base:rounded-ui-sm ${LINE_RING}`}>
      <Notice
        size="sm"
        tone={tone()}
        alert
        class="wrap-anywhere"
        action={<WriteToUs supportEmail={props.supportEmail} />}
      >
        {words()}
      </Notice>
    </div>
  );
}

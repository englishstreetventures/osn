import type { SessionFailureReason } from "@shared/rp-auth";
import type { RpAuthContextValue } from "@shared/rp-auth/solid";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { createMemo, createSignal, onFlush, Show } from "solid-js";

const FAILURE = {
  network: {
    tone: "danger",
    text: "Couldn't reach Cire. Check your connection and try again.",
  },
  rate_limited: {
    tone: "warn",
    text: "Too many tries for now. Wait a minute, then try again.",
  },
  server: {
    tone: "danger",
    text: "Cire is temporarily unavailable. Try again in a moment.",
  },
} as const satisfies Record<SessionFailureReason, { tone: "danger" | "warn"; text: string }>;

const CHECKING = "Checking…";

/**
 * "Try again" at the end of a notice about a read that failed. While the read
 * runs again the notice, its words and this button stay mounted, so the button
 * keeps its focus, and its word holds the width of "Checking…" at rest, so the
 * longer word never drops to the next line. A press during a check does nothing.
 */
export function RetryAction(props: { checking: boolean; onRetry: () => void }) {
  return (
    <NoticeAction
      onClick={() => {
        if (!props.checking) props.onRetry();
      }}
    >
      <span class="base:grid base:text-start">
        <span>{props.checking ? CHECKING : "Try again"}</span>
        <span aria-hidden="true" class="base:invisible base:h-0 base:overflow-hidden">
          {CHECKING}
        </span>
      </span>
    </NoticeAction>
  );
}

/**
 * The portals' answer to a session they could not read: why, and the one press
 * that asks again.
 *
 * One `Notice` holds both, the retry its `NoticeAction`, so the button is one
 * press from the sentence it answers. A rate limit is `warn`, since waiting
 * clears it; a network or server failure is `danger`.
 *
 * **Nothing moves while it checks** ({@link RetryAction}). The check starts in a
 * flush of its own: a session read again in the same flush as the press would
 * hold "Checking…" back until it landed.
 *
 * **Each failure is read out.** The words are drawn afresh when a check ends,
 * in the live region that was already there, so the same failure twice is
 * announced twice.
 *
 * It draws no page of its own: `RequireAuth` (`require-auth.tsx`) sets it in
 * the portal's frame.
 */
export default function SessionOutage(props: {
  reason: SessionFailureReason;
  /** Asks for the session again; settles once there is an answer. */
  onRetry: RpAuthContextValue["refresh"];
}) {
  const [checking, setChecking] = createSignal(false);
  const failure = createMemo<{ readonly reason: SessionFailureReason }>((shown) =>
    checking() && shown ? shown : { reason: props.reason },
  );

  const ask = async () => {
    try {
      await props.onRetry();
    } catch {
      return;
    } finally {
      setChecking(false);
    }
  };

  function retry() {
    setChecking(true);
    onFlush(() => void ask());
  }

  return (
    <Notice
      tone={FAILURE[failure().reason].tone}
      alert
      class="max-w-prose"
      action={<RetryAction checking={checking()} onRetry={retry} />}
    >
      <Show when={failure()} keyed>
        {(shown) => <span>{FAILURE[shown.reason].text}</span>}
      </Show>
    </Notice>
  );
}

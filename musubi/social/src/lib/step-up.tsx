import { hasPendingStepUp } from "@osn/auth-ui/pending-step-up";
import { clearPendingWaits } from "@osn/auth-ui/pending-waits";
import type { StepUpCause } from "@osn/auth-ui/StepUpDialog";
import type { StepUpPurpose } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import type { JSX } from "@solidjs/web";
import { createEffect, lazy, Loading, onCleanup, Show } from "solid-js";

import { createSharedSignal } from "./shared-signal";

const StepUpSheet = lazy(() => import("../components/StepUpSheet"));

/**
 * What the sheet says, and the ceremony its token is for. The line under the
 * title is required: a `reason` (why it asks) or, for a destructive action, a
 * `warning` (what it costs).
 */
export type StepUpRequest = {
  purpose: StepUpPurpose;
  /** The sheet's title; "Confirm it's you" when absent. */
  title?: string;
} & StepUpCause;

interface Pending {
  request: StepUpRequest;
  resolve: (token: string | null) => void;
}

export interface StepUp {
  /**
   * Opens the step-up sheet. Resolves with the step-up token once the person
   * has confirmed it is them and the sheet has gone, or with null when they
   * close it. One at a time: a second call while a sheet is open resolves
   * null at once.
   */
  ask: (request: StepUpRequest) => Promise<string | null>;
  /**
   * Comes back to a step-up the tab was waiting on when it was reloaded or
   * discarded. Call it once, as the screen is set up. When the active profile
   * is known, and an emailed link for `purpose` is still out under it, `run`
   * is called: it takes the screen back to where it asked and asks again,
   * which opens the sheet on that wait. Otherwise `none` is.
   *
   * The sheet hands nothing over by itself after that: the person presses
   * Continue once the link is confirmed.
   */
  resume: (purpose: StepUpPurpose, run: (profileId: string) => void, none?: () => void) => void;
  /** Whether a sheet is open. */
  open: () => boolean;
  /** Mount once, anywhere in the screen that asks. Draws nothing while closed. */
  Sheet: () => JSX.Element;
}

/**
 * A step-up a screen can wait on: `const token = await stepUp.ask(…)`.
 *
 * The sheet's code, with the passkey ceremony behind it, loads on the first
 * `ask`, so a screen that never asks never fetches it.
 *
 * An emailed link's wait goes with the screen: leaving it, even before the
 * sheet has loaded, forgets the wait.
 */
export function createStepUp(): StepUp {
  const [pending, setPending] = createSharedSignal<Pending | null>(null);
  const { activeProfileId } = useAuth();
  let resuming = false;
  onCleanup(() => {
    if (resuming) clearPendingWaits();
    pending()?.resolve(null);
  });

  const resume: StepUp["resume"] = (purpose, run, none) => {
    let looked = false;
    createEffect(
      () => activeProfileId(),
      (profileId) => {
        if (looked || profileId === null) return;
        looked = true;
        if (!hasPendingStepUp(purpose, profileId)) {
          none?.();
          return;
        }
        resuming = true;
        run(profileId);
      },
    );
  };

  const ask = (request: StepUpRequest) =>
    new Promise<string | null>((resolve) => {
      if (pending() !== null) {
        resolve(null);
        return;
      }
      setPending({ request: { ...request }, resolve });
    });

  const settle = (open: Pending, token: string | null) => {
    if (pending() !== open) return;
    resuming = false;
    setPending(null);
    open.resolve(token);
  };

  const Sheet = () => (
    <Show when={pending()} keyed>
      {(open) => (
        <Loading>
          <StepUpSheet
            {...open.request}
            onToken={(token) => settle(open, token.token)}
            onCancel={() => settle(open, null)}
          />
        </Loading>
      )}
    </Show>
  );

  return { ask, resume, open: () => pending() !== null, Sheet };
}

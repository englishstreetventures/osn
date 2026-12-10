import type { StepUpCause } from "@osn/auth-ui/StepUpDialog";
import type { StepUpPurpose } from "@osn/client";
import type { JSX } from "@solidjs/web";
import { lazy, Loading, onCleanup, Show } from "solid-js";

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
 */
export function createStepUp(): StepUp {
  const [pending, setPending] = createSharedSignal<Pending | null>(null);
  onCleanup(() => pending()?.resolve(null));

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

  return { ask, open: () => pending() !== null, Sheet };
}

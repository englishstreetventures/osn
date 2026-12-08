import { Button } from "@shared/ui/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { children as resolveChildren, Show } from "solid-js";

import { DialogActions } from "./DialogActions";

/** What a view is mounted in. See `AuthHeader`. */
export type ViewHost = "dialog" | "page";

type StepActionSize = Readonly<{ size: "sm" | "default"; class?: string }>;
const DIALOG_ACTION: StepActionSize = { size: "sm", class: "max-md:h-10" };
const PAGE_ACTION: StepActionSize = { size: "default" };

/**
 * The size a step's own action takes. In a dialog it is half of the footer's
 * pair, `sm` as Cancel is, 40px tall below `md`: at `sm` every pair the
 * package draws fits a 320px sheet on one line. On a page it keeps Button's
 * own size and spans the column. One object per host, never a new one: a
 * spread call in JSX runs again on every read of the props it supplies.
 */
export function stepAction(host: ViewHost): StepActionSize {
  return host === "dialog" ? DIALOG_ACTION : PAGE_ACTION;
}

export interface ViewStepProps {
  host: ViewHost;
  /** The step's fields, lines and other choices. */
  children: JSX.Element;
  /** The step's one action, sized by `stepAction`. None on a wait. */
  action?: JSX.Element;
  /**
   * The ways back inside the view ("Lost your passkey?", "Back"), each a
   * `StepLink`. Never the dialog's Cancel.
   */
  links?: JSX.Element;
  /**
   * The dialog's Cancel, first in the footer. Absent: no Cancel. Not drawn on
   * a page, whose way back is the title row's (`AuthHeader`). Cancel calls it
   * and closes nothing itself; Escape and a press outside are the host's
   * `onOpenChange`, which should run the same handler.
   */
  onCancel?: () => void;
  /** True while a call the view started runs, so nothing leaves the view meanwhile. */
  cancelDisabled?: boolean;
  /** Ids that describe Cancel, for a step that asks a question (`DialogActions`). */
  cancelDescribedBy?: string;
}

/**
 * One step of a view, laid out for its host. It renders siblings, so a step
 * with a `<form>` wraps the whole of it and Enter in a field still submits.
 *
 * - In a dialog: the body, padded 16px, with the links at its foot; then
 *   `DialogActions`, Cancel first and the action after it. A step that
 *   commits nothing of its own passes no action, and Cancel stands alone; a
 *   step with neither (a done line, which the host closes) draws no footer,
 *   and a body in which nothing shows draws no padded band.
 * - On a page: the body 24px under the title row with no side padding, the
 *   action spanning the column under it, then the links centred under the
 *   action.
 */
export function ViewStep(props: ViewStepProps) {
  // Resolved once each, so the dialog can tell an empty body from a full one
  // and nothing in it is built twice.
  const body = resolveChildren(() => props.children);
  const links = resolveChildren(() => props.links);
  const shown = () => body.toArray().length > 0 || links.toArray().length > 0;
  return (
    <Show
      when={props.host === "dialog"}
      fallback={
        <div class="flex flex-col gap-4 pt-6">
          {body()}
          {props.action}
          {links()}
        </div>
      }
    >
      <Show when={shown()}>
        <div class="flex flex-col gap-4 p-4">
          {body()}
          {links()}
        </div>
      </Show>
      <Show when={props.onCancel || props.action}>
        <DialogActions
          onCancel={props.onCancel}
          cancelDisabled={props.cancelDisabled}
          cancelDescribedBy={props.cancelDescribedBy}
        >
          {props.action}
        </DialogActions>
      </Show>
    </Show>
  );
}

/**
 * A way back inside a view: Button's `link` at `sm`, centred, and 40px tall
 * below `md` in a dialog, as every button in a sheet is.
 */
export function StepLink(props: {
  host: ViewHost;
  onClick: () => void;
  disabled?: boolean;
  children: JSX.Element;
}) {
  return (
    <Button
      type="button"
      variant="link"
      size="sm"
      class={props.host === "dialog" ? "self-center max-md:h-10" : "self-center"}
      onClick={() => props.onClick()}
      disabled={props.disabled}
    >
      {props.children}
    </Button>
  );
}

/**
 * A sentence ending in the way across to the other view of the pair, sign-in
 * or create-account: "No account yet? Create one", "Already have an account?
 * Sign in". Body copy with Button's `link` at `inline` for the action, since a
 * link inside a sentence is underlined at rest; centred at the foot of the
 * step's body, with the step's other links.
 */
export function SwitchLine(props: {
  lead: string;
  action: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary self-center text-center">
      {props.lead}{" "}
      <Button
        type="button"
        variant="link"
        size="inline"
        onClick={() => props.onClick()}
        disabled={props.disabled}
      >
        {props.action}
      </Button>
    </p>
  );
}

/**
 * Once a passkey is added and the person is still signed out, the heading and
 * line of that step: `Register`'s added end and `RecoveryLoginForm`'s
 * `enrolled` step, one meaning in one set of words.
 */
export const PASSKEY_ADDED_HEADING = "Passkey added";
export const PASSKEY_ADDED_LINE =
  "You're not signed in yet. Sign in with your new passkey to finish.";

/**
 * What a browser that cannot use passkeys is told, wherever a passkey is the
 * way on (`SignIn`, `Register`, `RecoveryLoginForm`'s chooser): the view's own
 * lead in an info `Notice`, then the ways forward that work, in plain words.
 * It names no API and offers nothing that needs the passkey support this
 * browser lacks, such as a phone's QR code or a security key.
 */
export function NoPasskeyHelp(props: { lead: JSX.Element }) {
  const line = "text-ui-sm leading-ui-snug text-ui-ink-secondary";
  return (
    <div class="flex flex-col gap-2">
      {/* A blocker that stops the flow here: an info notice, not body copy. */}
      <Notice tone="info" size="sm">
        {props.lead}
      </Notice>
      <p class={line}>You can:</p>
      {/* Wrapped lines hang under their text, as Musubi's other lists do. */}
      <ul class={`${line} list-disc pl-5`}>
        <li>If this page opened inside another app, open it in your browser instead.</li>
        <li>Update this browser, then reload this page.</li>
        <li>Try again on another phone or computer.</li>
      </ul>
    </div>
  );
}

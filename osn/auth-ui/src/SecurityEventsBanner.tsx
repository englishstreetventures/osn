import {
  describeAuthError,
  type SecurityEventKind,
  type SecurityEventsClient,
  type SecurityEventSummary,
  type StepUpClient,
  type TotpClient,
} from "@osn/client";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Notice } from "@shared/ui/ui/notice";
import { createEffect, createResource, createSignal, For, Show } from "solid-js";

import { StepUpDialog, type RunPasskeyCeremony } from "./StepUpDialog";

/**
 * Banner for out-of-band security events. Its host decides where it mounts —
 * a settings panel, or the application shell, where it is seen without being
 * looked for.
 *
 * Surfaces "somebody regenerated your recovery codes — was this you?" style
 * prompts on a loop that survives email filtering. The banner is the audit
 * trail's last-mile delivery: it keeps rendering until the user clicks
 * "Acknowledge" (and completes a step-up ceremony), regardless of whether
 * the notification email was delivered.
 *
 * It renders nothing rather than throwing when the list cannot be read. A
 * Solid resource rethrows its fetch error on read, and a host that mounts
 * this in an application shell has no page-sized blast radius to absorb that:
 * one 429 on a shared address would blank every route.
 *
 * Design notes
 * ------------
 * - The access token alone cannot dismiss the banner — the banner
 *   exists precisely to notice that compromise. Clicking "Acknowledge"
 *   opens `StepUpDialog` (passkey or OTP). On success the step-up token
 *   is posted to `/account/security-events/ack-all`, which clears every
 *   unacked event in one call.
 * - The UI removes rows optimistically from a local signal after
 *   a successful ack. No follow-up GET to the list endpoint — the server
 *   is already consistent and the refetch wasted a rate-limit slot.
 * - Each kind has a headline of its own (`HEADLINES`), all in the one warning
 *   tone; a kind the client does not list gets a general one, so osn-api can
 *   ship a new kind before the client learns of it.
 * - The footer says what to do about an event the reader does not recognise,
 *   and links to where they can do it when the host says where
 *   (`securityHref`).
 */

export interface SecurityEventsBannerProps {
  client: SecurityEventsClient;
  stepUpClient: StepUpClient;
  /**
   * Executes the browser-side WebAuthn assertion. Same shape as
   * `StepUpDialog.runPasskeyCeremony`. Pass undefined to hide the passkey
   * option in the step-up modal (OTP-only fallback).
   */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /**
   * TOTP client. Supplied, the step-up dialog offers the authenticator-app
   * factor — `security_event_ack` admits it. Omitted, it does not.
   * See `StepUpDialog.totpClient`.
   */
  totpClient?: TotpClient;
  /** Product name shown in this banner's copy — e.g. "Musubi". */
  productName: string;
  /**
   * Where the person can act on an event they do not recognise: the host's
   * security settings, where they sign out devices and remove factors (Musubi:
   * `/settings#security`). Given, the footer's sentence ends in a link there,
   * in the same tab. Omitted, the sentence names no place.
   */
  securityHref?: string;
  /**
   * Reports how many events the banner is showing, whenever that settles: 0
   * when the account has none, 0 when the list could not be read, and 0 again
   * once an acknowledgement clears them.
   *
   * Never called while the first read is still in flight, so a host can tell
   * "nothing to show" from "not known yet" and stack its own banners
   * underneath without one flashing in before this one arrives. Omit it and
   * the banner behaves exactly as it does without it.
   */
  onVisibleCountChange?: (count: number) => void;
}

function formatTs(ts: number): string {
  return new Date(ts * 1000).toLocaleString();
}

/**
 * Each kind's headline, in plain words, all in the one warning tone (the
 * owner's D18 A). Where osn-api emails a notice for the kind, the headline is
 * that email's subject (`shared/email/src/templates/security.ts`), so the two
 * say the same thing. A `Record`, so a kind the client lists without a
 * headline fails the type check.
 */
const HEADLINES = {
  recovery_code_generate: (p) => `Your ${p} recovery codes were regenerated`,
  recovery_code_consume: (p) => `A recovery code was used on your ${p} account`,
  recovery_code_lockout: (p) => `Too many wrong recovery codes were tried on your ${p} account`,
  account_recovered: (p) => `Your ${p} account was recovered`,
  recovery_otp_lockout: (p) =>
    `Too many wrong numbers were entered on links to get back into your ${p} account`,
  recovery_link_declined: (p) => `A request to get back into your ${p} account was turned down`,
  step_up_link_lockout: (p) =>
    `Too many wrong numbers were entered on links to confirm an action on your ${p} account`,
  step_up_link_declined: (p) =>
    `A request to confirm a sensitive action on your ${p} account was turned down`,
  passkey_register: (p) => `A passkey was added to your ${p} account`,
  passkey_delete: (p) => `A passkey was removed from your ${p} account`,
  passkey_reclaimed: (p) =>
    `A passkey was removed from your ${p} account to make room for a new one`,
  recovery_disowned: (p) =>
    `A recovery of your ${p} account was undone, and every device was signed out`,
  totp_enrolled: (p) => `An authenticator app was added to your ${p} account`,
  totp_disabled: (p) => `The authenticator app on your ${p} account was removed`,
  cross_device_login: (p) => `A new device signed in to your ${p} account`,
  account_deletion_scheduled: (p) => `Your ${p} account is scheduled for deletion`,
  account_deletion_cancelled: (p) => `Your ${p} account will not be deleted`,
  account_deletion_completed: (p) => `Your ${p} account has been deleted`,
  app_deletion_scheduled: (p) => `Your data in an app you use with ${p} is scheduled for deletion`,
  app_deletion_cancelled: (p) => `Your data in an app you use with ${p} will not be deleted`,
  app_deletion_completed: (p) => `Your data in an app you use with ${p} has been deleted`,
  email_changed: (p) => `The email on your ${p} account was changed`,
} satisfies Record<SecurityEventKind, (product: string) => string>;

/**
 * The event's headline, or a general one for a kind this client does not
 * list: osn-api types `kind` as a plain string, so it can send a kind before
 * the client learns of it.
 */
function headlineFor(kind: string, productName: string): string {
  return Object.hasOwn(HEADLINES, kind)
    ? HEADLINES[kind as SecurityEventKind](productName)
    : `Something changed on your ${productName} account`;
}

export function SecurityEventsBanner(props: SecurityEventsBannerProps) {
  // `events` loads once on mount. An ack-all that clears every event shown
  // empties the banner without reading the list again, which would spend a
  // rate-limit slot per click. One that clears fewer (osn-api keeps an email
  // change on show for a while, whatever is acknowledged) reads it again, so
  // what it kept stays on screen.
  const [serverEvents, { refetch }] = createResource(async () => {
    const res = await props.client.list();
    return res.events;
  });
  const [localRemovedAll, setLocalRemovedAll] = createSignal(false);
  const visibleEvents = (): readonly SecurityEventSummary[] => {
    if (localRemovedAll()) return [];
    // `.error` before the value: reading a rejected resource rethrows, and
    // this component renders inside an application shell. `latest`, so a read
    // again keeps the events on screen and joins no Suspense boundary.
    if (serverEvents.error) return [];
    return serverEvents.latest ?? [];
  };

  // Reported after the read settles, never during it, so a host stacking its
  // own banners under this one can distinguish "none" from "not yet known".
  createEffect(() => {
    if (serverEvents.loading) return;
    props.onVisibleCountChange?.(visibleEvents().length);
  });

  const [error, setError] = createSignal<string | null>(null);
  const [stepUpOpen, setStepUpOpen] = createSignal(false);
  const [busy, setBusy] = createSignal(false);

  async function onStepUpToken(token: { token: string }) {
    setStepUpOpen(false);
    setBusy(true);
    setError(null);
    try {
      const shown = visibleEvents().length;
      const { acknowledged } = await props.client.acknowledgeAll({
        stepUpToken: token.token,
      });
      if (acknowledged >= shown) setLocalRemovedAll(true);
      else void refetch();
    } catch (e) {
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Show when={visibleEvents().length > 0}>
        {/* The error sits on the page ground, never on the warn wash: danger ink
            on the wash falls under the 4.5:1 text floor in light. */}
        <div class="flex flex-col gap-2">
          <Show when={error()}>
            {(msg) => (
              <Notice tone="danger" size="inline" alert>
                {msg()}
              </Notice>
            )}
          </Show>
          {/* The one message box drawn by hand: the warn edge and wash with
              the ink left alone, which `Notice tone="warn"` would paint warn. */}
          <div class="border-ui-warn/40 bg-ui-warn/10 rounded-ui-md flex flex-col gap-2 border p-3">
            <For each={visibleEvents()}>
              {(event: SecurityEventSummary) => (
                <div class="flex flex-col gap-0.5">
                  <span
                    data-testid="security-event-headline"
                    class="text-ui-ink text-ui-sm font-medium"
                  >
                    {headlineFor(event.kind, props.productName)}
                  </span>
                  <span class="text-ui-xs text-ui-ink-secondary">
                    {formatTs(event.createdAt)}
                    <Show when={event.uaLabel}> · {event.uaLabel}</Show>
                  </span>
                </div>
              )}
            </For>
            <p class="text-ui-xs text-ui-ink-secondary">
              If this wasn't you, sign out the devices you don't know and remove anything you didn't
              add
              <Show when={props.securityHref} fallback=".">
                {(href) => (
                  <>
                    , in{" "}
                    <a href={href()} class={buttonVariants({ variant: "link", size: "inline" })}>
                      your security settings
                    </a>
                    .
                  </>
                )}
              </Show>
            </p>
            <p class="text-ui-xs text-ui-ink-secondary">
              To put these away, choose Acknowledge and confirm it's you.
            </p>
            <div class="flex justify-end">
              <Button
                variant="outline"
                size="sm"
                class="max-md:h-10"
                onClick={() => setStepUpOpen(true)}
                disabled={busy()}
              >
                Acknowledge
              </Button>
            </div>
          </div>
        </div>
      </Show>
      <Show when={stepUpOpen()}>
        <StepUpDialog
          client={props.stepUpClient}
          onToken={onStepUpToken}
          onCancel={() => setStepUpOpen(false)}
          runPasskeyCeremony={props.runPasskeyCeremony}
          totpClient={props.totpClient}
          reason="To acknowledge these alerts, confirm it's you."
          purpose="security_event_ack"
        />
      </Show>
    </>
  );
}

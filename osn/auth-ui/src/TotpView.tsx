import {
  describeAuthError,
  type StepUpClient,
  type StepUpToken,
  type TotpClient,
  type TotpEnrollment,
  type TotpStatus,
} from "@osn/client";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { labelVariants } from "@shared/ui/ui/label";
import { Notice } from "@shared/ui/ui/notice";
import { OtpInput } from "@shared/ui/ui/otp-input";
import { QrCode } from "@shared/ui/ui/qr-code";
import { createSignal, createUniqueId, onCleanup, Show } from "solid-js";

import { createCopy } from "./clipboard";
import { dayDate, lastUsedLine } from "./dates";
import { describedBy, fieldError, plainError, type FieldError } from "./error-lines";
import { LoadFailed } from "./LoadFailed";
import { RowPlaceholder } from "./RowPlaceholder";
import { ownRead, writeEnd, type SettingsRead, type WriteEnd } from "./settings-read";
import { SettingsRow } from "./SettingsRow";
import { StepUpDialog, type RunPasskeyCeremony } from "./StepUpDialog";

/**
 * Settings-panel surface for the account's authenticator app. Sits beside
 * `PasskeysView` and `RecoveryCodesView`, and completes the set: a passkey is
 * how you get in, recovery codes and an authenticator are how you get back in
 * when every passkey is gone.
 *
 * Design notes
 * ------------
 * - **The secret is shown once and then never again.** `enrollBegin` returns
 *   it, `GET /totp/status` does not, and there is no second read anywhere. It
 *   lives in one signal that is cleared on success, on cancel and on unmount,
 *   so the only window in which it exists in this component is the one where
 *   the user is looking at it. It leaves the page only when the person asks:
 *   Copy, or a copy of a selection inside the key, puts it on the clipboard
 *   without its spaces. Nothing clears it from there later: the page cannot
 *   read the clipboard to see whether it still holds the key without asking
 *   for a permission, and writing over it blind would throw away whatever the
 *   person copied since. A device name holding eight or more of the key's
 *   characters in a row, however spaced, cased or cut short, is refused
 *   before it is sent, so a pasted key does not become a label stored and
 *   shown in plain text.
 * - **The base32 key is the QR's text alternative**, which is why it is
 *   selectable text rather than part of the picture. Somebody using a screen
 *   reader, a desktop authenticator, or a phone that cannot photograph its own
 *   screen types it in; the QR is the shortcut, not the path. It is drawn in
 *   groups of four, a space between, so it is read aloud and typed a group at
 *   a time and a line breaks only between groups.
 * - Enrolling and removing are both step-up gated for the reason passkey
 *   registration is: a stolen access token must not silently bind an
 *   attacker's authenticator, and must not silently remove the real one.
 * - The authenticator can authorise its own removal — the disable ceremony
 *   accepts a TOTP code, which proves the person still holds the device they
 *   are asking to unbind.
 * - The status may be one the host remembered, being read again behind it
 *   (`read`). Add and Remove are busy from the press until that read lands,
 *   then act only if it still says so.
 */

export interface TotpViewProps {
  /** TOTP client, built via `createTotpClient({ issuerUrl, authFetch })`. */
  client: TotpClient;
  /** Step-up client, built via `createStepUpClient({ issuerUrl, authFetch })`. */
  stepUpClient: StepUpClient;
  /**
   * Executes the browser-side WebAuthn assertion for the step-up ceremony.
   * Kept caller-side so the host picks the WebAuthn wrapper.
   */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /**
   * The host cannot deliver mail: the step-up sheet offers no emailed link.
   * See `StepUpDialog.passkeyOnly`. No host passes it today.
   */
  passkeyOnly?: boolean;
  /**
   * The status, read by the host (Musubi's page cache), which may draw it
   * from memory and read it again behind it. Read once, when the view mounts.
   * Omitted, the view reads `client.status()` itself.
   */
  read?: SettingsRead<TotpStatus>;
}

type Pending = "enroll" | "disable" | null;

const KEY_COPY_FAILED = "Couldn't copy the setup key. Copy it by hand.";
const NAME_HOLDS_KEY = "That's your setup key. Name the device, or leave this blank.";

/** The setup key in groups of four, a space between. */
function groupsOfFour(key: string): string {
  return key.match(/.{1,4}/g)?.join(" ") ?? key;
}

/** How many of the key's characters in a row make a name hold it. */
const KEY_RUN = 8;

/** Text in the key's alphabet alone: upper case, A to Z and 2 to 7. */
function inKeyAlphabet(text: string): string {
  return text.toUpperCase().replace(/[^A-Z2-7]/g, "");
}

/**
 * Whether a device name holds `KEY_RUN` or more of the key's characters in a
 * row, however it was spaced, separated, cased or cut short by the field's
 * 64 characters.
 */
function holdsKey(name: string, key: string): boolean {
  const typed = inKeyAlphabet(name);
  const whole = inKeyAlphabet(key);
  for (let at = 0; at + KEY_RUN <= whole.length; at += 1) {
    if (typed.includes(whole.slice(at, at + KEY_RUN))) return true;
  }
  return false;
}

/**
 * A copy of a selection inside the key takes the key without its spaces, as
 * Copy does. A selection that reaches outside it is copied as the browser
 * would.
 */
function copyKeyWithoutSpaces(event: ClipboardEvent & { currentTarget: HTMLElement }) {
  const selection = document.getSelection();
  // One range with something in it; anything else is the browser's to copy.
  if (!event.clipboardData || !selection || selection.rangeCount !== 1) return;
  if (selection.isCollapsed) return;
  if (!event.currentTarget.contains(selection.getRangeAt(0).commonAncestorContainer)) return;
  event.preventDefault();
  event.clipboardData.setData("text/plain", selection.toString().replace(/\s+/g, ""));
}

/** The row's meta lines, in the passkey rows' words; no "Added" line without its day. */
function metaLines(status: TotpStatus): readonly [string] | readonly [string, string] {
  const used = lastUsedLine(status.lastUsedAt);
  return status.createdAt === null ? [used] : [`Added ${dayDate(status.createdAt)}`, used];
}

export function TotpView(props: TotpViewProps) {
  const [heading, setHeading] = createSignal<HTMLHeadingElement>();
  const status = props.read ?? ownRead(() => props.client.status());
  /**
   * The status once a read has landed, and nothing before, after one failed,
   * or after a change to it, until it is read again: the view shows its own
   * placeholder meanwhile.
   */
  const current = status.value;
  /** A first read, or one after a change, is out. */
  const loading = () => status.state() === "pending";
  /** The app's name, or what the row calls an unnamed one. */
  const appName = () => current()?.label?.trim() || "Authenticator app";

  // The only place the shared secret exists in this component. Cleared on
  // every exit from the enrolment panel, including unmount.
  const [enrollment, setEnrollment] = createSignal<TotpEnrollment | null>(null);
  const [code, setCode] = createSignal("");
  const [label, setLabel] = createSignal("");
  const [pending, setPending] = createSignal<Pending>(null);
  const [busy, setBusy] = createSignal(false);
  // A refused code sits under the code boxes, tied to them; any other
  // failure under the heading's note. Errors are lines, never toasts: toasts
  // are for success.
  const [error, setError] = createSignal<(FieldError & { code: boolean }) | null>(null);
  const codeError = () => (error()?.code ? error() : null);
  const codeLabelId = createUniqueId();
  const codeErrorId = createUniqueId();
  const keyLabelId = createUniqueId();
  // A device name that holds the key: refused here, under the name field.
  const [nameError, setNameError] = createSignal(false);
  const nameErrorId = createUniqueId();
  let nameInput: HTMLInputElement | undefined;
  // The key's Copy: "Copied" beside it, or the refused line above it. Held
  // across panels, so a second panel's first "Copied" is still read out.
  const clip = createCopy(KEY_COPY_FAILED);

  function clearEnrollment() {
    setEnrollment(null);
    setCode("");
    setLabel("");
    setNameError(false);
    clip.reset();
  }

  function copyKey() {
    const shown = enrollment();
    if (!shown) return;
    void clip.copy(shown.totpSecret, () => enrollment() === shown);
  }

  onCleanup(clearEnrollment);

  // The action pressed while the status is read again: busy until it lands.
  const [checking, setChecking] = createSignal<Pending>(null);
  const locked = () => busy() || pending() !== null || checking() !== null;

  /**
   * Opens the step-up for `action` once no read of the status is out, and
   * only if the status then still says `enrolled` is `wanted`. Busy from the
   * press; when no read is out the wait ends before anything paints.
   */
  async function onFreshStatus(action: "enroll" | "disable", wanted: boolean) {
    if (locked()) return;
    setError(null);
    setChecking(action);
    let fresh: TotpStatus | undefined;
    try {
      fresh = await status.settled();
    } finally {
      setChecking(null);
    }
    if (fresh?.enrolled === wanted) {
      setPending(action);
      return;
    }
    // The pressed button went with what the read changed: say so, and keep
    // focus on the panel. A failed read says so in its own line.
    if (fresh) {
      setError({
        ...plainError(
          action === "enroll"
            ? "An authenticator app is already set up."
            : "That authenticator app is no longer set up.",
        ),
        code: false,
      });
    }
    heading()?.focus();
  }

  const requestEnroll = () => void onFreshStatus("enroll", false);

  // The step-up sheet asks before the removal: its title names it, its warning
  // says what it costs, and the factor picked there commits it.
  const requestDisable = () => void onFreshStatus("disable", true);

  async function handleStepUp(token: StepUpToken) {
    const action = pending();
    if (!action) return;
    setBusy(true);
    setError(null);
    let finish: ((end: WriteEnd<TotpStatus>) => void) | undefined;
    try {
      if (action === "enroll") {
        // Starting an enrolment changes no status; the step-up before it
        // moved a factor's "Last used", so the tab is read again.
        finish = status.write();
        setEnrollment(
          await props.client.enrollBegin({
            stepUpToken: token.token,
          }),
        );
        finish("unchanged");
      } else {
        finish = status.write();
        await props.client.disable({
          stepUpToken: token.token,
        });
        finish("unknown");
        clearEnrollment();
        toast.success("Authenticator app removed");
      }
    } catch (e) {
      finish?.(action === "enroll" ? "unchanged" : writeEnd(e));
      setError({ ...plainError(describeAuthError(e)), code: false });
    } finally {
      setBusy(false);
      setPending(null);
    }
  }

  async function confirmEnrollment() {
    const shown = enrollment();
    if (busy() || code().length !== 6 || !shown) return;
    if (holdsKey(label(), shown.totpSecret)) {
      setNameError(true);
      nameInput?.focus();
      return;
    }
    setBusy(true);
    setError(null);
    // The confirm runs no step-up: the one before the enrolment began did.
    const finish = status.write({ steppedUp: false });
    try {
      await props.client.enrollComplete({
        code: code(),
        label: label().trim() || undefined,
      });
      // Before anything else can fail: once the credential exists the secret
      // has no further use here, and the panel that displays it must not
      // survive this line.
      clearEnrollment();
      // Its times are the server's: read again, the placeholder meanwhile.
      finish("unknown");
      toast.success("Authenticator app added");
    } catch (e) {
      finish(writeEnd(e));
      // The pending secret is parked server-side for ten minutes. Past that
      // the code cannot be checked against anything and the user has to start
      // again — so the error keeps the panel, and "Cancel" is the way out.
      setError({ ...fieldError(describeAuthError(e, "code"), e), code: true });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class="flex flex-col gap-3">
      {/* The heading, the intro, then the action: a phone's order. Below `md`
          the intro takes the row's whole width, so the action sits under it
          at its own width. From `md` the intro goes last, so the action sits
          beside the heading, and still wraps under it when the two do not fit. */}
      <div class="flex flex-wrap items-center justify-between gap-x-2 gap-y-3">
        <h2
          ref={setHeading}
          tabindex="-1"
          class="text-ui-ink text-ui-md font-ui-title focus:outline-none"
        >
          Authenticator app
        </h2>
        <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary basis-full md:order-last">
          A six-digit code from an app on your phone. It needs neither your email nor the device
          holding your passkey, so it works when both are out of reach.
        </p>
        <Show when={current()?.enrolled === false && enrollment() === null}>
          <Button
            size="sm"
            class="max-md:h-10"
            onClick={requestEnroll}
            busy={checking() === "enroll"}
            disabled={checking() !== "enroll" && locked()}
          >
            {checking() === "enroll" ? "Checking…" : "Add an authenticator app"}
          </Button>
        </Show>
      </div>

      <Show when={!error()?.code && error()}>
        {(line) => (
          <Notice tone="danger" size="inline" alert>
            {line().text}
          </Notice>
        )}
      </Show>

      {/* The status row's place: a row's placeholder while a read is out, the
          failure, or the enrolled app. Drawn only when one of them shows, so
          an account with none set up gets no empty slot. */}
      <Show
        when={
          enrollment() === null &&
          (loading() || status.state() === "errored" || current()?.enrolled === true)
        }
      >
        <div aria-busy={loading() || undefined}>
          <Show when={loading()}>
            <RowPlaceholder />
          </Show>
          <Show when={status.failure()}>
            {(failure) => (
              <LoadFailed
                lead="Your authenticator app didn't load."
                error={failure().error}
                onRetry={status.retry}
              />
            )}
          </Show>
          <Show when={current()?.enrolled === true}>
            <SettingsRow
              name={appName()}
              meta={metaLines(current()!)}
              actions={
                <Button
                  variant="outline"
                  size="sm"
                  class="max-md:h-10"
                  onClick={requestDisable}
                  busy={checking() === "disable"}
                  disabled={checking() !== "disable" && locked()}
                  aria-label={`${checking() === "disable" ? "Checking" : "Remove"} ${appName()}`}
                >
                  {checking() === "disable" ? "Checking…" : "Remove"}
                </Button>
              }
            />
          </Show>
        </div>
      </Show>

      <Show when={enrollment()}>
        {(secret) => (
          // Below `md` the step drops its frame, so the code row keeps the
          // column Settings' card gives it (§4 Layout in DESIGN.md).
          // A step, not a row, so not a `Card`: `Card` cannot drop its edge
          // below `md`.
          <div class="rounded-ui-md border-ui-hairline flex flex-col gap-4 border p-4 max-md:border-0 max-md:p-0">
            <div class="flex flex-col gap-1">
              <h3 class="text-ui-ink text-ui-base font-medium">
                Scan this with your authenticator app
              </h3>
              <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
                Then enter the six-digit code it shows, to prove the app is set up.
              </p>
            </div>

            <QrCode
              value={secret().otpauthUri}
              // Never the URI itself: it carries the whole shared secret, and
              // an accessible name is read aloud and copied into tooling.
              label="QR code to set up your authenticator app. If you can't scan it, use the setup key below."
            />

            {/* The key, its Copy and what the copy did: a figure, the code
                listing it is, named by its caption, since `code` takes no
                name of its own. */}
            <figure aria-labelledby={keyLabelId} class="flex flex-col gap-1.5">
              <figcaption class={labelVariants()} id={keyLabelId}>
                Or enter this setup key by hand
              </figcaption>
              {/* Selectable text, not an image: this is the QR's text
                  alternative and the only path for anyone who cannot scan.
                  Two lines on a phone break evenly, four groups each. */}
              <code
                translate="no"
                class="bg-ui-surface-sunk rounded-ui-md font-ui-mono text-ui-sm text-ui-ink px-3 py-2 text-balance select-all"
                onCopy={copyKeyWithoutSpaces}
              >
                {groupsOfFour(secret().totpSecret)}
              </code>
              {/* 12px from the key and from Copy, as `RecoveryCodesView`'s
                  copy line sits between its well and its buttons. */}
              <Show when={clip.failure()}>
                {(line) => (
                  <Notice tone="danger" size="inline" alert class="mt-1.5">
                    {line()}
                  </Notice>
                )}
              </Show>
              {/* "Copied" is said beside Copy, outside it (a button's content
                  is not reliably read out), by a region drawn before any copy
                  so the word arriving is announced. On the button's own row,
                  so nothing moves as it comes and goes. */}
              <div class="mt-1.5 flex items-center gap-3">
                <Button
                  variant="outline"
                  class="max-md:h-10"
                  onClick={copyKey}
                  aria-label="Copy setup key"
                >
                  <CopyGlyph tone="tertiary" />
                  Copy
                </Button>
                <output
                  aria-live="polite"
                  aria-atomic="true"
                  class="text-ui-sm leading-ui-snug text-ui-ink-secondary"
                >
                  {clip.said()}
                </output>
              </div>
            </figure>

            <Field labelTreatment="plain" label="Name this device (optional)">
              {(field) => (
                <>
                  <Input
                    ref={nameInput}
                    id={field.id}
                    aria-describedby={describedBy(
                      field["aria-describedby"],
                      nameError() && nameErrorId,
                    )}
                    aria-invalid={nameError() || undefined}
                    value={label()}
                    maxLength={64}
                    // A name, not a credential: no password manager offers to
                    // fill it, and nothing typed here, a pasted key included,
                    // goes to a spelling service.
                    autocomplete="off"
                    spellcheck={false}
                    autocorrect="off"
                    placeholder="iPhone"
                    onInput={(e) => {
                      setLabel(e.currentTarget.value);
                      setNameError(false);
                    }}
                  />
                  <Show when={nameError()}>
                    <Notice tone="danger" size="inline" alert id={nameErrorId}>
                      {NAME_HOLDS_KEY}
                    </Notice>
                  </Show>
                </>
              )}
            </Field>

            <div class="flex flex-col gap-1.5">
              <span class={labelVariants()} id={codeLabelId}>
                Code from the app
              </span>
              <OtpInput
                value={code()}
                onChange={setCode}
                status={codeError()?.invalid ? "error" : busy() ? "verifying" : "idle"}
                autofocus
                aria-labelledby={codeLabelId}
                aria-describedby={describedBy(codeError() && codeErrorId)}
              />
              <Show when={codeError()}>
                {(line) => (
                  <Notice tone="danger" size="inline" alert id={codeErrorId}>
                    {line().text}
                  </Notice>
                )}
              </Show>
            </div>

            {/* 40px below `md`, as every action in the Security panels. */}
            <div class="flex gap-2">
              <Button
                class="max-md:h-10"
                onClick={confirmEnrollment}
                busy={busy()}
                disabled={!busy() && code().length !== 6}
              >
                {busy() ? "Checking…" : "Confirm"}
              </Button>
              <Button
                variant="ghost"
                class="max-md:h-10"
                onClick={() => {
                  clearEnrollment();
                  setError(null);
                }}
                disabled={busy()}
              >
                Cancel
              </Button>
            </div>
          </div>
        )}
      </Show>

      <Show when={pending()}>
        {(action) => (
          <StepUpDialog
            client={props.stepUpClient}
            onToken={handleStepUp}
            onCancel={() => setPending(null)}
            runPasskeyCeremony={props.runPasskeyCeremony}
            passkeyOnly={props.passkeyOnly}
            // Removing an authenticator may be authorised by that same
            // authenticator — holding the device is the proof that matters.
            totpClient={action() === "disable" ? props.client : undefined}
            title={action() === "disable" ? `Remove ${appName()}?` : undefined}
            {...(action() === "disable"
              ? {
                  warning:
                    "You'll lose it as a way back into your account. Confirm it's you to remove it.",
                }
              : { reason: "To add an authenticator app, confirm it's you." })}
            purpose={action() === "enroll" ? "totp_enroll" : "totp_disable"}
          />
        )}
      </Show>
    </div>
  );
}

import type { LoginClient, RecoveryClient, RegistrationClient } from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import { browserSupportsWebAuthn, startAuthentication } from "@simplewebauthn/browser";
import {
  createEffect,
  createRenderEffect,
  createSignal,
  createUniqueId,
  flush,
  Show,
  onSettled,
} from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { describedBy, fieldError, plainError, type FieldError } from "./error-lines";
import { describePasskeyError } from "./passkey-errors";
import { forgetDraft, forgetEnrolling } from "./pending-sign-up";
import { hasPendingRecovery, RecoveryLoginForm, type RecoveryHold } from "./RecoveryLoginForm";
import type { RunPasskeyRegistration } from "./StepUpDialog";
import { TurnstileWidget, turnstileEnabled } from "./TurnstileWidget";
import { NoPasskeyHelp, StepLink, stepAction, SwitchLine, ViewStep } from "./ViewParts";

/**
 * Shared sign-in component. WebAuthn (passkey or security key) is the only
 * primary login factor. If the environment lacks WebAuthn support we show
 * an informational screen rather than a broken form; users can still click
 * through to recovery-code login.
 *
 * Drives `/login/passkey/*` through an injected `LoginClient`, talks to
 * `AuthProvider.adoptSession` from `@osn/client/solid`, and never redirects
 * the browser.
 */

type View = "passkey" | "recovery";

// Musubi imports views by subpath, so the recovery wait's probe comes from here.
export { hasPendingRecovery };
export type { RecoveryHold };

interface SignInBaseProps {
  client: LoginClient;
  /** Needed for the "Lost your passkey?" escape hatch. */
  recoveryClient: RecoveryClient;
  /**
   * Enables the two recovery factors that end in passkey enrolment (an emailed
   * link, an authenticator code). Both mint a restricted session whose only
   * permitted action is enrolling a passkey, so both need a registration
   * client and a ceremony runner to finish. Omit either and only the
   * recovery-code path is offered.
   */
  registrationClient?: RegistrationClient;
  /** Executes the browser-side WebAuthn attestation for that enrolment. */
  runPasskeyRegistration?: RunPasskeyRegistration;
  onSuccess?: () => void;
  /**
   * Cloudflare Turnstile sitekey (public, build-time). When provided, the
   * identifier-bound passkey form renders the Turnstile challenge and gates
   * "Continue" on it (the token rides on `/login/passkey/begin`). The silent
   * conditional-UI (autofill) ceremony does NOT carry a token — it runs in the
   * background before the user touches the widget, and osn-api only enforces the
   * gate on the explicit begin call. Omitted/blank ⇒ no widget, no gate.
   */
  turnstileSiteKey?: string;
  /** Colour scheme of the Turnstile challenge: the host's theme, else the device's (`"auto"`). */
  turnstileTheme?: "light" | "dark" | "auto";
  /** Product name shown in this dialog's copy — e.g. "Musubi". */
  productName: string;
  /**
   * Takes the person to the host's create-account view. Given, the passkey
   * form ends with "No account yet? Create one".
   */
  onCreateAccount?: () => void;
  /**
   * Told when the recovery view starts holding a restricted recovery session,
   * and with `null` when it lets go (`RecoveryLoginForm`'s `onHoldChange`).
   * Meanwhile a close would lose a session the person has just proved they
   * own: a dialog host refuses Escape, a press outside and a drag
   * (`dismissible={false}`) and runs `hold.cancel` on Escape and a press
   * outside, which asks first, as the footer's Cancel does; a page host takes
   * away its own ways off the view. The page's Cancel in the title row hides
   * meanwhile.
   */
  onHoldChange?: (hold: RecoveryHold | null) => void;
}

/**
 * What the view is mounted in. See `AuthHeader`.
 *
 * - `"dialog"`: inside `@shared/ui`'s `Dialog`, whose name its title becomes.
 *   `onCancel` is required: it is the footer's Cancel, first beside each
 *   step's action, and always reads "Cancel". It closes nothing itself;
 *   Escape and a press outside are the host's `onOpenChange`, which should
 *   run the same handler.
 * - `"page"`: on a page such as `/authorize`, with no padding at the sides.
 *   Cancel, when the page gives `onCancel`, sits at the title row's end, in
 *   the page's words (`cancelLabel`).
 */
export type SignInProps = SignInBaseProps &
  (
    | { host: "dialog"; onCancel: () => void }
    | { host: "page"; onCancel?: () => void; cancelLabel?: string }
  );

export function SignIn(props: SignInProps) {
  const { adoptSession } = useAuth();
  const client = props.client;

  // Feature-detect on mount so test code can toggle the underlying mock
  // between renders without needing a fresh import. The background
  // (conditional-UI) ceremony starts then too, from the same reading: the
  // signal shows the write only once flushed.
  const [webauthnSupported, setWebauthnSupported] = createSignal(false);
  onSettled(() => {
    const supported = browserSupportsWebAuthn();
    setWebauthnSupported(supported);
    if (supported) void startConditionalPasskey();
  });

  // A tab waiting on an emailed recovery link opens on the recovery view, which
  // resumes the wait.
  const [view, setView] = createSignal<View>(hasPendingRecovery() ? "recovery" : "passkey");
  const [identifier, setIdentifier] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  // The line under the identifier field, and whether it came from the passkey
  // attempt — that one carries the "Lost your passkey?" pointer.
  const [error, setError] = createSignal<(FieldError & { passkey: boolean }) | null>(null);
  const errorId = createUniqueId();
  const [signedIn, setSignedIn] = createSignal(false);
  // The recovery view's held session, while there is one.
  const [hold, setHold] = createSignal<RecoveryHold | null>(null);
  let root: HTMLDivElement | undefined;
  // Turnstile token — REQUIRED only when a sitekey is provided.
  const [turnstileToken, setTurnstileToken] = createSignal<string | null>(null);
  const turnstileOn = () => turnstileEnabled(props.turnstileSiteKey);
  // Bound to the widget once it mounts; lets us force a fresh token after the
  // current one is redeemed by `/login/passkey/begin` (tokens are single-use).
  let resetTurnstile: (() => void) | undefined;

  let continueButton: HTMLButtonElement | undefined;
  // Where focus waits for Continue to take it, while the verification
  // challenge has no token yet; null when nothing waits.
  const [waitingOn, setWaitingOn] = createSignal<HTMLElement | null>(null);

  /**
   * Moves to `next` with this form's error left behind, and focus on the new
   * view's marked control (`data-step-focus`): the identifier field, the
   * recovery chooser's action, or the no-passkey view's action. The passkey
   * form coming back with the identifier filled in puts focus on Continue
   * instead, so a phone's keyboard does not rise for a field with nothing left
   * to type (the owner's "Continue when filled", #2050). Called from handlers
   * only, so the view is drawn when it looks; the dialog's opening is the
   * host's, and moves nothing here.
   */
  function show(next: View) {
    setError(null);
    setView(next);
    // The passkey form's challenge goes with it, and so does its token: one
    // held across a recovery may have run out, and the form that comes back
    // draws a new challenge.
    if (next !== "passkey") setTurnstileToken(null);
    setWaitingOn(null);
    // Drawn before it is looked at.
    flush();
    if (next === "passkey" && identifier().trim() && continueButton) {
      if (!continueButton.disabled) {
        continueButton.focus();
        return;
      }
      if (holdForContinue()) return;
    }
    root?.querySelector<HTMLElement>("[data-step-focus]")?.focus();
  }

  /**
   * While Continue is disabled waiting on the verification challenge's token
   * (a disabled button takes no focus), the challenge, what Continue waits
   * on, holds focus: `TurnstileWidget`'s group, `tabindex="-1"`, no mark,
   * read as "Human verification challenge". Continue takes it once it can,
   * unless focus leaves the challenge first. False when there is no
   * challenge to hold it.
   */
  function holdForContinue(): boolean {
    const challenge = root?.querySelector<HTMLElement>('[role="group"][tabindex="-1"]');
    if (!challenge) return false;
    challenge.focus();
    setWaitingOn(challenge);
    challenge.addEventListener(
      "focusout",
      () => {
        if (waitingOn() === challenge) setWaitingOn(null);
      },
      { once: true },
    );
    return true;
  }

  // Continue takes the focus the challenge held for it once it can.
  createEffect(
    () => {
      const held = waitingOn();
      if (!held || view() !== "passkey" || busy()) return null;
      if (!identifier().trim() || (turnstileOn() && !turnstileToken())) return null;
      return held;
    },
    (held) => {
      if (!held) return;
      setWaitingOn(null);
      if (document.activeElement === held) continueButton?.focus();
    },
  );

  // A token that expires, or one a reset drops, disables Continue: if Continue
  // has focus then, the challenge takes it before the button is disabled, so
  // it never falls to the page, and hands it back with the next token. A
  // render effect made before the button, so it runs before the button is
  // redrawn.
  createRenderEffect(
    () => !busy() && turnstileOn() && !turnstileToken(),
    (lost) => {
      if (lost && continueButton && document.activeElement === continueButton) holdForContinue();
    },
  );

  /** The recovery form, with this form's error left behind. */
  function openRecovery() {
    show("recovery");
  }

  /**
   * Once a sign-in's session is published, a sign-up kept in this browser has
   * nothing left to resume: the sign-in replaced the cookie its passkey step
   * stood for. So what was typed on the sign-up form (this tab's) and the
   * account the passkey step was for (the browser's) both go, on every host
   * this view is mounted in.
   */
  function forgetSignUp() {
    forgetDraft();
    forgetEnrolling();
  }

  async function finishWithSession(session: Parameters<typeof adoptSession>[0]) {
    await adoptSession(session);
    forgetSignUp();
    setSignedIn(true);
    toast.success("Signed in");
    props.onSuccess?.();
  }

  async function submitPasskey(e: Event) {
    e.preventDefault();
    if (busy() || !identifier().trim()) return;
    if (turnstileOn() && !turnstileToken()) {
      setError({
        ...plainError("Please complete the verification challenge below."),
        passkey: false,
      });
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const trimmed = identifier().trim();
      const token = turnstileToken() ?? undefined;
      let beginResult: { options: Parameters<typeof startAuthentication>[0]["optionsJSON"] };
      try {
        // Pass the token only when present so the no-Turnstile call shape is
        // unchanged (single-arg `passkeyBegin(identifier)`).
        beginResult = (await (token
          ? client.passkeyBegin(trimmed, token)
          : client.passkeyBegin(trimmed))) as typeof beginResult;
      } finally {
        // The server checks the token before it answers, so `/begin` has
        // spent it whether it accepted or refused. Tokens are single-use, so
        // retire it and ask the widget for a fresh one — otherwise any retry
        // replays the spent token, the server refuses it, and the user is
        // trapped on the sign-in screen. Cloudflare only refreshes a token
        // when it expires (~300s), never when it is spent.
        if (turnstileOn()) resetTurnstile?.();
      }
      const assertion = await startAuthentication({ optionsJSON: beginResult.options });
      const { session } = await client.passkeyComplete({ identifier: trimmed, assertion });
      await finishWithSession(session);
    } catch (err) {
      // Never the error's own text: the server's and the browser's words stay
      // off the screen, and two failures the server answers alike read alike.
      setError({
        ...fieldError(describePasskeyError(err, "authentication"), err),
        passkey: true,
      });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Discoverable-credential (conditional-UI) flow. Kicks off on mount when
   * the browser supports `mediation: "conditional"` and the user has at
   * least one resident credential for the RP. The ceremony runs in the
   * background — if the user ignores the autofill prompt, nothing happens
   * and the regular identifier flow still works.
   */
  async function startConditionalPasskey() {
    if (typeof window === "undefined") return;
    // lib.dom declares `PublicKeyCredential` as always present. It is absent
    // wherever WebAuthn is — older browsers, and the jsdom test env — so the
    // local type keeps the member optional and the detection below real.
    const PKC: {
      isConditionalMediationAvailable?: () => Promise<boolean>;
    } = window.PublicKeyCredential ?? {};
    if (typeof PKC.isConditionalMediationAvailable !== "function") return;
    try {
      const available = await PKC.isConditionalMediationAvailable();
      if (!available) return;
      const beginResult = (await client.passkeyBegin()) as {
        options: Parameters<typeof startAuthentication>[0]["optionsJSON"];
        challengeId?: string;
      };
      if (!beginResult.challengeId) return;
      const assertion = await startAuthentication({
        optionsJSON: beginResult.options,
        useBrowserAutofill: true,
      });
      const { session } = await client.passkeyComplete({
        challengeId: beginResult.challengeId,
        assertion,
      });
      await finishWithSession(session);
    } catch {
      // Silent fail — conditional UI is opportunistic. A real failure
      // surfaces when the user submits via the form.
    }
  }

  const title = () =>
    view() === "recovery" ? "Recover your account" : `Sign in to ${props.productName}`;
  // The dialog's way out, first in each step's footer; a page's is its title row's.
  const dismiss = () => (props.host === "dialog" ? props.onCancel : undefined);
  const page = () => (props.host === "page" ? props : undefined);
  const lostPasskey = () => (
    <StepLink host={props.host} onClick={openRecovery} disabled={busy()}>
      Lost your passkey?
    </StepLink>
  );

  return (
    <div class="flex flex-col" ref={root}>
      {/* The one title in the view: the recovery form below draws none, so
          a dialog keeps one name as the view switches. */}
      <Show when={page()} fallback={<AuthHeader host="dialog" title={title()} />}>
        {(onPage) => (
          <AuthHeader
            host="page"
            title={title()}
            // Gone while a recovery session is held: leaving the view would
            // lose it.
            onCancel={hold() ? undefined : onPage().onCancel}
            cancelLabel={onPage().cancelLabel}
            cancelDisabled={busy()}
          />
        )}
      </Show>

      {/* The host closes the dialog on success, so this line has no footer. */}
      <Show when={signedIn()}>
        <ViewStep host={props.host}>
          <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">You&apos;re all set.</p>
        </ViewStep>
      </Show>

      {/* Primary WebAuthn flow. The step sits inside the form, footer and
          all, so Enter in the field submits. */}
      <Show when={!signedIn() && view() === "passkey" && webauthnSupported()}>
        <form onSubmit={submitPasskey} class="flex flex-col">
          <ViewStep
            host={props.host}
            onCancel={dismiss()}
            cancelDisabled={busy()}
            action={
              // The other reasons apply only while idle: begin spends the
              // token, and the widget drops it before the passkey prompt has
              // closed.
              <Button
                ref={(el: HTMLButtonElement) => (continueButton = el)}
                type="submit"
                {...stepAction(props.host)}
                busy={busy()}
                disabled={!busy() && (!identifier().trim() || (turnstileOn() && !turnstileToken()))}
              >
                {busy() ? "Verifying…" : "Continue"}
              </Button>
            }
            links={
              <>
                {lostPasskey()}
                <Show when={props.onCreateAccount}>
                  {(onCreateAccount) => (
                    <SwitchLine
                      lead="No account yet?"
                      action="Create one"
                      onClick={onCreateAccount()}
                      disabled={busy()}
                    />
                  )}
                </Show>
              </>
            }
          >
            <Field labelTreatment="plain" label="Email or @handle">
              {(field) => (
                <>
                  <Input
                    id={field.id}
                    type="text"
                    required
                    autocomplete="username webauthn"
                    autocapitalize="none"
                    spellcheck="false"
                    data-step-focus
                    value={identifier()}
                    // Typing in the field the line is about clears the line.
                    onInput={(e) => {
                      setIdentifier(e.currentTarget.value);
                      setError(null);
                    }}
                    aria-describedby={describedBy(field["aria-describedby"], error() && errorId)}
                    aria-invalid={error()?.invalid ? "true" : undefined}
                  />
                  <Show when={error()}>
                    {(line) => (
                      <Notice tone="danger" size="inline" alert id={errorId}>
                        {line().text}
                        {/* The passkey sentence names no cause, so the way in
                            without one sits beside it. */}
                        <Show when={line().passkey}>
                          {" "}
                          <NoticeAction onClick={openRecovery}>Lost your passkey?</NoticeAction>
                        </Show>
                      </Notice>
                    )}
                  </Show>
                </>
              )}
            </Field>
            {/* Turnstile challenge — renders only when a sitekey is provided. */}
            <TurnstileWidget
              siteKey={props.turnstileSiteKey}
              theme={props.turnstileTheme}
              onToken={setTurnstileToken}
              onReady={(c) => (resetTurnstile = c.reset)}
              alternative="Signing in with a recovery code doesn't need this challenge: choose “Lost your passkey?”."
            />
          </ViewStep>
        </form>
      </Show>

      {/* No WebAuthn support in this environment */}
      <Show when={!signedIn() && view() === "passkey" && !webauthnSupported()}>
        <ViewStep
          host={props.host}
          onCancel={dismiss()}
          action={
            // The step's one way forward. In a dialog it is the footer's
            // commit beside a `secondary` Cancel; on a page it stays the
            // `secondary` fallback it has always been.
            <Button
              type="button"
              {...stepAction(props.host)}
              variant={props.host === "dialog" ? "default" : "secondary"}
              data-step-focus
              onClick={openRecovery}
            >
              Use a recovery code instead
            </Button>
          }
        >
          <NoPasskeyHelp
            lead={`You sign in to ${props.productName} with a passkey, and this browser can't use one.`}
          />
        </ViewStep>
      </Show>

      {/* Recovery escape hatch */}
      <Show when={!signedIn() && view() === "recovery"}>
        <RecoveryLoginForm
          {...(props.host === "dialog"
            ? { host: "dialog" as const, onDismiss: props.onCancel }
            : { host: "page" as const })}
          client={props.recoveryClient}
          registrationClient={props.registrationClient}
          runPasskeyRegistration={props.runPasskeyRegistration}
          turnstileSiteKey={props.turnstileSiteKey}
          turnstileTheme={props.turnstileTheme}
          productName={props.productName}
          onSuccess={() => {
            // The recovery form calls this once its session is published.
            forgetSignUp();
            setSignedIn(true);
            props.onSuccess?.();
          }}
          // Back to sign-in, with the identifier a recovery was granted for
          // once its passkey is added.
          onCancel={(signInAs) => {
            if (signInAs) setIdentifier(signInAs);
            show("passkey");
          }}
          onHoldChange={(next) => {
            setHold(next);
            props.onHoldChange?.(next);
          }}
        />
      </Show>
    </div>
  );
}

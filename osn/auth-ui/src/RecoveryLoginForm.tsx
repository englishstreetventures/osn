import {
  describeAuthError,
  type EmailRecoveryRequest,
  type RecoveryClient,
  type RecoveryProfile,
  type RegistrationClient,
  type Session,
} from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { epochMilliseconds } from "@shared/temporal/now";
import { Button } from "@shared/ui/ui/button";
import { Field, type FieldControlProps } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { labelVariants } from "@shared/ui/ui/label";
import { Notice } from "@shared/ui/ui/notice";
import { OtpInput } from "@shared/ui/ui/otp-input";
import { browserSupportsWebAuthn } from "@simplewebauthn/browser";
import type { JSX } from "@solidjs/web";
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  createUniqueId,
  flush,
  onCleanup,
  onSettled,
  Show,
} from "solid-js";

import { CheckEmailView, type CheckEmailStatus } from "./CheckEmailView";
import { describedBy, fieldError, plainError, statusOf, type FieldError } from "./error-lines";
import { IDENTIFIER_HINT } from "./handle-copy";
import { LINK_SENDS_PER_REQUEST } from "./link-lockout";
import { createLinkPoll, type LinkPollStep } from "./link-poll";
import { describePasskeyError } from "./passkey-errors";
import { storedWait, writeStoredWait, type Waiting } from "./pending-recovery";
import type { RunPasskeyRegistration } from "./StepUpDialog";
import { TurnstileWidget, turnstileEnabled } from "./TurnstileWidget";
import {
  NoPasskeyHelp,
  PASSKEY_ADDED_HEADING,
  PASSKEY_ADDED_LINE,
  StepLink,
  stepAction,
  ViewStep,
} from "./ViewParts";

/**
 * Every way back into an account that is not a passkey.
 *
 * Mounted from the "Lost your passkey?" link on `<SignIn>`. Three factors, and
 * the first is unlike the other two:
 *
 * 1. **A recovery code** mints an ordinary session. The user is signed in and
 *    can do anything; this component adopts the session and hands off.
 * 2. **An emailed link** and **3. an authenticator-app code** each mint a
 *    *restricted* recovery session, whose one permitted action is enrolling a
 *    passkey. So those two paths end in an enrolment screen, not a signed-in
 *    app — see `wiki/osn/account-recovery-factors.md` §B.
 *
 * The emailed link
 * ----------------
 * This tab begins, shows `CheckEmailView` with the request's number, and
 * polls with the claim secret; the person opens the link on any device and
 * types the number there. The restricted session comes to this tab, never to
 * the device that opened the link. The wait is kept in this tab's
 * `sessionStorage` (the request, its claim secret, the address — never the
 * number), so a reload or a discarded tab resumes it; the number comes back
 * from the first poll. See `wiki/osn/email-links.md`.
 *
 * Why the restricted paths never adopt their session
 * --------------------------------------------------
 * Adopting early unmounts this component: `@musubi/social` hides its auth
 * dialogs the moment `session()` is truthy, which is the trap
 * `wiki/osn/passkey-primary.md` records against registration.
 *
 * Adopting *late* is no better. These paths hold `osn-recovery`, as
 * `<Register>`'s passkey step does, and `POST /passkey/register/complete`
 * returns no new token set — it lifts the restriction on the session row, but
 * cannot rewrite a token already in the browser. Publishing it would announce
 * a signed-in user whose token every ordinary route rejects. `<Register>`
 * renews the cookie after enrolling and publishes the renewal; this form does
 * not.
 *
 * So a successful factor recovery ends by handing the user back to sign-in
 * with a passkey they now hold. That costs one ceremony and buys something:
 * the new credential is proven to work while the user is still in a position
 * to recover again if it does not.
 *
 * Keeping the held session alive
 * ------------------------------
 * Holding the session also means holding it outside `authFetch`, so nothing
 * refreshes it silently. The access token would die at the ordinary
 * `accessTokenTtl` while the row behind it stayed usable for the rest of its
 * fifteen minutes, and the user would be sent back to the start with two
 * thirds of the window unspent. This screen therefore redeems the refresh
 * cookie itself, through `refreshHeldSession` — a grant that returns a fresh
 * token set without adopting it. Rotation carries the row's absolute deadline
 * forward rather than extending it, so refreshing can renew the token but can
 * never buy more time than the session was granted.
 */

interface RecoveryLoginFormBaseProps {
  client: RecoveryClient;
  /**
   * Needed by the two restricted paths, which end in passkey enrolment.
   * Without it — or without `runPasskeyRegistration` — neither is offered,
   * because neither could be finished.
   */
  registrationClient?: RegistrationClient;
  /**
   * Executes the browser-side WebAuthn attestation. Kept caller-side, as
   * everywhere else in this package, so the host picks the WebAuthn wrapper
   * and the enrolment ceremony stays out of this package's import graph.
   */
  runPasskeyRegistration?: RunPasskeyRegistration;
  /**
   * Cloudflare Turnstile sitekey. When provided, all three recovery factor
   * steps render the challenge and ride the token on `/login/recovery/complete`,
   * `/login/recovery/email/begin`, and `/login/recovery/totp/complete`.
   */
  turnstileSiteKey?: string;
  /** Colour scheme of the Turnstile challenge: the host's theme, else the device's (`"auto"`). */
  turnstileTheme?: "light" | "dark" | "auto";
  /**
   * The product the recovery email is about, named on the emailed link's
   * waiting screen where it says to look in the junk or spam folder.
   */
  productName?: string;
  onSuccess?: () => void;
  /**
   * Back to sign-in: "Back to sign in" on the chooser, shown only when this
   * is given, with no argument; and "Sign in with your new passkey" once a
   * passkey is added, with the identifier the recovery was granted for (the
   * address on the emailed link, or the "Email or @handle" typed for the
   * authenticator), so sign-in can open with it filled in.
   */
  onCancel?: (identifier?: string) => void;
  /**
   * Told when the form starts holding a restricted recovery session, and with
   * `null` when it lets go (the passkey added, the session timed out, Start
   * again, Leave, or the form unmounting). It is told once per session, not
   * on each renewal. A host that can close the view while a session is held
   * should refuse to (`dismissible={false}`), since a close would lose a
   * session the person has just proved they own. Every way of letting go but
   * the passkey also ends the session on the server, by its own token.
   */
  onHoldChange?: (hold: RecoveryHold | null) => void;
}

/** A held recovery session, as the host is told of it (`onHoldChange`). */
export interface RecoveryHold {
  /**
   * In a dialog, the footer's Cancel: it asks before leaving the session, and
   * on that question goes back to the passkey step. A host runs it on Escape
   * and on a press outside, which it refuses meanwhile, so those ask first as
   * Cancel does. Absent on a page, which draws no Cancel.
   */
  readonly cancel?: () => void;
}

/**
 * What the form is mounted in. `SignIn` passes its own.
 *
 * - `"dialog"`: each step's action sits in a `DialogFooter`, Cancel first.
 *   `onDismiss` is that Cancel, which leaves the dialog; it is held while a
 *   call this form started runs, and not while a Resend runs.
 * - `"page"`: each step's action spans the column under it, its ways back
 *   centred under that, with no Cancel.
 */
export type RecoveryLoginFormProps = RecoveryLoginFormBaseProps &
  ({ host: "dialog"; onDismiss: () => void } | { host: "page" });

const RESEND_WAIT_SECONDS = 120;

const LIMIT_LINE =
  "We've sent all the links we can for this request. Use the newest one, or go back and start again.";
const RESEND_FAILED_LINE = "We couldn't send a new link just now. Try again in a moment.";

export { hasPendingRecovery } from "./pending-recovery";

type View =
  | "choose"
  | "code"
  | "email-identify"
  | "email-verify"
  | "totp"
  | "enrol"
  | "enrolled"
  | "expired";

type Factor = "email" | "totp" | "code";

interface HeldRecovery {
  session: Session;
  profile: RecoveryProfile;
}

const REFRESH_LEAD_MS = 30_000;

const MIN_RETRY_GAP_MS = 2_000;

export function RecoveryLoginForm(props: RecoveryLoginFormProps) {
  const { adoptSession, refreshHeldSession } = useAuth();

  const webauthnSupported = browserSupportsWebAuthn();

  const [view, setView] = createSignal<View>("choose");
  const [leaving, setLeaving] = createSignal(false);
  const [signInAs, setSignInAs] = createSignal("");
  const [identifier, setIdentifier] = createSignal("");
  const [email, setEmail] = createSignal("");
  const [code, setCode] = createSignal("");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<FieldError | null>(null);
  const errorId = createUniqueId();
  const totpCodeLabelId = createUniqueId();
  const leaveQuestionId = createUniqueId();
  const leaveLineId = createUniqueId();
  let root: HTMLDivElement | undefined;
  let codeInput: HTMLInputElement | undefined;
  let totpRow: HTMLDivElement | undefined;
  const factorButtons: Partial<Record<Factor, HTMLButtonElement>> = {};
  const [held, setHeld] = createSignal<HeldRecovery | null>(null);
  const [turnstileToken, setTurnstileToken] = createSignal<string | null>(null);
  const turnstileOn = () => turnstileEnabled(props.turnstileSiteKey);
  let resetTurnstile: (() => void) | undefined;
  let submitButton: HTMLButtonElement | undefined;
  const [waitingOnChallenge, setWaitingOnChallenge] = createSignal<HTMLElement | null>(null);

  const [waiting, setWaitingSignal] = createSignal<Waiting | null>(null);
  let waitingOn: Waiting | null = null;
  function setWaiting(next: Waiting | null) {
    waitingOn = next;
    setWaitingSignal(next);
  }
  const [pairingCode, setPairingCode] = createSignal<string | undefined>(undefined);
  const [linkStatus, setLinkStatus] = createSignal<CheckEmailStatus>("waiting");
  const [linkError, setLinkError] = createSignal<string | undefined>(undefined);
  const linkPoll = createLinkPoll(pollRecovery);

  let expiryTimer: ReturnType<typeof setTimeout> | undefined;

  let epoch = 0;

  let inFlight: Promise<unknown> = Promise.resolve();
  function serialise<T>(op: () => Promise<T>): Promise<T> {
    const next = inFlight.then(op, op);
    inFlight = next.catch(() => {});
    return next;
  }

  let disposed = false;

  onCleanup(() => {
    disposed = true;
    epoch += 1;
    clearTimeout(expiryTimer);
    const current = held();
    if (current !== null) {
      endOnServer(current.session);
      const tell = props.onHoldChange;
      if (tell) queueMicrotask(() => tell(null));
    }
    if (waitingOn !== null) {
      linkPoll.stop();
      writeStoredWait(null);
    }
  });

  function show(next: View, focusOn?: () => HTMLElement | undefined) {
    setError(null);
    setLeaving(false);
    setTurnstileToken(null);
    resetTurnstile = undefined;
    submitButton = undefined;
    setWaitingOnChallenge(null);
    setView(next);
    flush();
    (focusOn?.() ?? root?.querySelector<HTMLElement>("[data-step-focus]"))?.focus();
  }

  const challengeReadyForSubmit = () => {
    const current = view();
    if (current === "code") return Boolean(identifier().trim() && code().trim());
    if (current === "email-identify") return Boolean(email().trim());
    if (current === "totp") return Boolean(identifier().trim() && code().length === 6);
    return false;
  };

  function holdForSubmit(): boolean {
    const challenge = root?.querySelector<HTMLElement>('[role="group"][tabindex="-1"]');
    if (!challenge) return false;
    challenge.focus();
    setWaitingOnChallenge(challenge);
    challenge.addEventListener(
      "focusout",
      () => {
        setWaitingOnChallenge((prev) => (prev === challenge ? null : prev));
      },
      { once: true },
    );
    return true;
  }

  createEffect(
    () => {
      const heldChallenge = waitingOnChallenge();
      if (!heldChallenge || busy()) return null;
      if (!challengeReadyForSubmit() || (turnstileOn() && !turnstileToken())) return null;
      return heldChallenge;
    },
    (heldChallenge) => {
      if (!heldChallenge) return;
      setWaitingOnChallenge(null);
      if (document.activeElement === heldChallenge) submitButton?.focus();
    },
  );

  createRenderEffect(
    () => !busy() && turnstileOn() && !turnstileToken() && challengeReadyForSubmit(),
    (lost) => {
      if (lost && submitButton && document.activeElement === submitButton) holdForSubmit();
    },
  );

  const restrictedFactorsAvailable = () =>
    webauthnSupported &&
    props.registrationClient !== undefined &&
    props.runPasskeyRegistration !== undefined;

  onSettled(() => {
    const resumed = storedWait();
    if (!resumed) return;
    if (!restrictedFactorsAvailable()) {
      writeStoredWait(null);
      return;
    }
    setEmail(resumed.email);
    setWaiting(resumed);
    setView("email-verify");
    linkPoll.now();
  });

  function endOnServer(session: Session) {
    void Promise.resolve()
      .then(() => props.client.endRecoverySession({ accessToken: session.accessToken }))
      .catch(() => {});
  }

  function expire() {
    if (disposed) return;
    epoch += 1;
    clearTimeout(expiryTimer);
    const current = held();
    if (current !== null) endOnServer(current.session);
    setHeld(null);
    show("expired");
  }

  function armExpiry(session: Session) {
    clearTimeout(expiryTimer);
    if (disposed) return;
    expiryTimer = setTimeout(expire, Math.max(0, session.expiresAt - epochMilliseconds()));
  }

  function scheduleRefresh(session: Session) {
    clearTimeout(expiryTimer);
    if (disposed) return;
    const untilExpiry = session.expiresAt - epochMilliseconds();
    if (untilExpiry <= REFRESH_LEAD_MS) {
      armExpiry(session);
      return;
    }
    const mine = epoch;
    expiryTimer = setTimeout(() => void refreshHeld(mine), untilExpiry - REFRESH_LEAD_MS);
  }

  function scheduleRetry(session: Session) {
    clearTimeout(expiryTimer);
    if (disposed) return;
    const gap = (session.expiresAt - epochMilliseconds()) / 2;
    if (gap < MIN_RETRY_GAP_MS) {
      expire();
      return;
    }
    const mine = epoch;
    expiryTimer = setTimeout(() => void refreshHeld(mine), gap);
  }

  async function refreshHeld(mine: number) {
    const current = held();
    if (mine !== epoch || !current) return;
    try {
      const { session } = await serialise(refreshHeldSession);
      if (mine !== epoch) return;
      setHeld({ ...current, session });
      scheduleRefresh(session);
    } catch {
      if (mine !== epoch) return;
      scheduleRetry(current.session);
    }
  }

  function beginRestricted(result: HeldRecovery, grantedFor: string) {
    if (disposed) {
      endOnServer(result.session);
      return;
    }
    epoch += 1;
    const previous = held();
    if (previous !== null) endOnServer(previous.session);
    setHeld(result);
    setSignInAs(grantedFor);
    scheduleRefresh(result.session);
    setCode("");
    show("enrol");
  }

  function waitOn(request: Waiting, number: string) {
    setPairingCode(number);
    setWaiting(request);
    setLinkStatus("waiting");
    setLinkError(undefined);
    show("email-verify");
    writeStoredWait(request);
    linkPoll.start();
  }

  function leaveWait() {
    linkPoll.stop();
    setWaiting(null);
    setPairingCode(undefined);
    writeStoredWait(null);
  }

  async function pollRecovery(): Promise<LinkPollStep> {
    const request = waitingOn;
    if (!request) return "stop";
    const answer = await props.client.emailRecoveryStatus({
      requestId: request.requestId,
      claimSecret: request.claimSecret,
    });
    if (answer.status === "complete") {
      leaveWait();
      beginRestricted({ session: answer.session, profile: answer.profile }, request.email);
      return "stop";
    }
    if (waitingOn !== request) return "wait";
    if (answer.status === "pending") {
      if (answer.pairingCode !== undefined) setPairingCode(answer.pairingCode);
      return "wait";
    }
    writeStoredWait(null);
    setLinkError(undefined);
    setLinkStatus("expired");
    return "stop";
  }

  function backToIdentify() {
    leaveWait();
    show("email-identify");
  }

  async function resendLink() {
    const request = waitingOn;
    if (!request) return;
    if (linkStatus() === "expired") {
      backToIdentify();
      return;
    }
    setLinkStatus("waiting");
    setLinkError(undefined);
    let answer: { status: "sent" | "limit" | "expired" };
    try {
      answer = await props.client.emailRecoveryResend({
        requestId: request.requestId,
        claimSecret: request.claimSecret,
      });
    } catch (err) {
      setLinkError(RESEND_FAILED_LINE);
      setLinkStatus("error");
      throw err;
    }
    if (answer.status === "sent") {
      linkPoll.start();
      return;
    }
    if (answer.status === "limit") {
      setLinkError(LIMIT_LINE);
      setLinkStatus("error");
      throw new Error(LIMIT_LINE);
    }
    linkPoll.stop();
    writeStoredWait(null);
    setLinkStatus("expired");
    throw new Error("The link expired");
  }

  function restart(from?: Factor) {
    leaveWait();
    epoch += 1;
    clearTimeout(expiryTimer);
    const current = held();
    if (current !== null) endOnServer(current.session);
    setHeld(null);
    setCode("");
    show("choose", from ? () => factorButtons[from] : undefined);
  }

  function startAgain() {
    restart();
  }

  async function submitRecoveryCode(e: Event) {
    e.preventDefault();
    if (busy() || !identifier().trim() || !code().trim()) return;
    if (turnstileOn() && !turnstileToken()) {
      setError(plainError("Please complete the verification challenge above."));
      return;
    }
    setBusy(true);
    setError(null);
    const mine = epoch;
    try {
      const token = turnstileToken() ?? undefined;
      let result: Awaited<ReturnType<RecoveryClient["loginWithRecoveryCode"]>>;
      try {
        const payload: Parameters<RecoveryClient["loginWithRecoveryCode"]>[0] = {
          identifier: identifier().trim(),
          code: code().trim(),
        };
        if (token) payload.turnstileToken = token;
        result = await props.client.loginWithRecoveryCode(payload);
      } finally {
        if (turnstileOn()) resetTurnstile?.();
      }
      await adoptSession(result.session);
      props.onSuccess?.();
    } catch (err) {
      if (mine !== epoch || view() !== "code") return;
      const line = fieldError(describeAuthError(err, "recovery"), err);
      setError(line);
      if (line.invalid) {
        setCode("");
        codeInput?.focus();
      }
    } finally {
      setBusy(false);
    }
  }

  async function sendEmailLink(e: Event) {
    e.preventDefault();
    if (busy() || !email().trim()) return;
    if (turnstileOn() && !turnstileToken()) {
      setError(plainError("Please complete the verification challenge above."));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const address = email().trim();
      let begun: EmailRecoveryRequest;
      try {
        begun = await props.client.emailRecoveryBegin({
          identifier: address,
          turnstileToken: turnstileToken() ?? undefined,
        });
      } finally {
        if (turnstileOn()) resetTurnstile?.();
      }
      waitOn(
        {
          requestId: begun.requestId,
          claimSecret: begun.claimSecret,
          expiresAt: begun.expiresAt,
          email: address,
        },
        begun.pairingCode,
      );
    } catch (err) {
      setError(fieldError(describeAuthError(err, "details"), err));
    } finally {
      setBusy(false);
    }
  }

  async function verifyTotpCode() {
    if (busy() || !identifier().trim() || code().length !== 6) return;
    if (turnstileOn() && !turnstileToken()) {
      setError(plainError("Please complete the verification challenge above."));
      return;
    }
    setBusy(true);
    setError(null);
    const sentFor = identifier().trim();
    const mine = epoch;
    let emptied = false;
    try {
      const token = turnstileToken() ?? undefined;
      const payload: Parameters<RecoveryClient["totpRecoveryComplete"]>[0] = {
        identifier: sentFor,
        code: code(),
      };
      if (token) payload.turnstileToken = token;
      beginRestricted(await props.client.totpRecoveryComplete(payload), sentFor);
    } catch (err) {
      if (turnstileOn()) resetTurnstile?.();
      if (mine !== epoch || view() !== "totp") return;
      const line = fieldError(describeAuthError(err, "recovery"), err);
      if (line.invalid || statusOf(err) === 0) {
        setCode("");
        emptied = true;
      }
      setError(line);
    } finally {
      setBusy(false);
      if (emptied) {
        flush();
        totpRow?.querySelector<HTMLInputElement>("input")?.focus();
      }
    }
  }

  async function freshToken(): Promise<string | null> {
    const current = held();
    if (!current) return null;
    if (current.session.expiresAt - epochMilliseconds() > REFRESH_LEAD_MS) {
      return current.session.accessToken;
    }
    const mine = epoch;
    try {
      const { session } = await serialise(refreshHeldSession);
      if (mine !== epoch) return null;
      setHeld({ ...current, session });
      scheduleRefresh(session);
      return session.accessToken;
    } catch {
      return null;
    }
  }

  async function enrolPasskey() {
    const recovery = held();
    const client = props.registrationClient;
    const run = props.runPasskeyRegistration;
    if (!recovery || !client || !run || busy()) return;
    setBusy(true);
    setError(null);
    try {
      const beginToken = await freshToken();
      if (beginToken === null) {
        expire();
        return;
      }
      const options = await serialise(() =>
        client.passkeyRegisterBegin({
          profileId: recovery.profile.id,
          accessToken: beginToken,
        }),
      );
      const attestation = await run(options);
      const completeToken = await freshToken();
      if (completeToken === null) {
        expire();
        return;
      }
      await serialise(() =>
        client.passkeyRegisterComplete({
          profileId: recovery.profile.id,
          accessToken: completeToken,
          attestation,
        }),
      );
      epoch += 1;
      clearTimeout(expiryTimer);
      setHeld(null);
      show("enrolled");
    } catch (err) {
      setError(plainError(describePasskeyError(err, "registration")));
    } finally {
      setBusy(false);
    }
  }

  const errorLine = () => (
    <Show when={error()}>
      {(line) => (
        <Notice tone="danger" size="inline" alert id={errorId}>
          {line().text}
        </Notice>
      )}
    </Show>
  );
  const tie = (field: FieldControlProps) => ({
    id: field.id,
    "aria-describedby": describedBy(field["aria-describedby"], error() && errorId),
    "aria-invalid": error()?.invalid ? ("true" as const) : undefined,
  });
  const codeRow = (labelId: string) => ({
    "aria-labelledby": labelId,
    "aria-describedby": describedBy(error() && errorId),
    status: error()?.invalid
      ? ("error" as const)
      : busy()
        ? ("verifying" as const)
        : ("idle" as const),
  });

  function askToLeave() {
    setLeaving(true);
    flush();
    root?.querySelector<HTMLElement>(`[aria-describedby~="${leaveQuestionId}"]`)?.focus();
  }

  function stay() {
    setLeaving(false);
    flush();
    root?.querySelector<HTMLElement>("[data-step-focus]")?.focus();
  }

  const dismiss = () => {
    if (props.host !== "dialog") return undefined;
    const onDismiss = props.onDismiss;
    return () => {
      if (busy()) return;
      if (held() !== null) {
        if (leaving()) stay();
        else askToLeave();
        return;
      }
      if (view() === "email-verify") leaveWait();
      onDismiss();
    };
  };

  function leave() {
    if (props.host !== "dialog") return;
    epoch += 1;
    clearTimeout(expiryTimer);
    const current = held();
    if (current !== null) endOnServer(current.session);
    setHeld(null);
    setCode("");
    props.onDismiss();
  }

  const holding = createMemo(() => held() !== null);
  createEffect(
    holding,
    (isHeld) => {
      props.onHoldChange?.(isHeld ? { cancel: dismiss() } : null);
    },
    { defer: true },
  );
  const step = (parts: { action?: JSX.Element; links?: JSX.Element; children: JSX.Element }) => (
    <ViewStep
      host={props.host}
      onCancel={dismiss()}
      cancelDisabled={busy()}
      action={parts.action}
      links={parts.links}
    >
      {parts.children}
    </ViewStep>
  );
  const backLink = (label: string, onClick: () => void) => (
    <StepLink host={props.host} onClick={onClick} disabled={busy()}>
      {label}
    </StepLink>
  );
  const factorClass = () => (props.host === "dialog" ? "max-md:h-10" : undefined);
  const line = "text-ui-sm leading-ui-snug text-ui-ink-secondary";
  const stepHeading = "text-ui-ink text-ui-base font-medium focus:outline-none";
  const typed = (set: (value: string) => void) => (value: string) => {
    set(value);
    setError(null);
  };
  const recoveryCodeButton = (asAction: boolean) => (
    <Button
      {...(asAction ? stepAction(props.host) : { variant: "outline" as const })}
      class={asAction ? stepAction(props.host).class : factorClass()}
      ref={(el: HTMLButtonElement) => (factorButtons.code = el)}
      data-step-focus={asAction || undefined}
      onClick={() => show("code")}
    >
      Use a recovery code
    </Button>
  );

  return (
    <div class="flex flex-col" ref={root}>
      <Show when={view() === "choose"}>
        {step({
          action: (
            <Show when={restrictedFactorsAvailable()} fallback={recoveryCodeButton(true)}>
              <Button
                {...stepAction(props.host)}
                ref={(el: HTMLButtonElement) => (factorButtons.email = el)}
                data-step-focus
                onClick={() => show("email-identify")}
              >
                Email me a link
              </Button>
            </Show>
          ),
          links: <Show when={props.onCancel}>{(back) => backLink("Back to sign in", back())}</Show>,
          children: (
            <>
              <p class={line}>Pick how you'd like to prove this account is yours.</p>
              <Show when={restrictedFactorsAvailable()}>
                <div class="flex flex-col gap-2">
                  <Button
                    variant="outline"
                    class={factorClass()}
                    ref={(el: HTMLButtonElement) => (factorButtons.totp = el)}
                    onClick={() => show("totp")}
                  >
                    Use your authenticator app
                  </Button>
                  {recoveryCodeButton(false)}
                </div>
              </Show>
              <Show when={!webauthnSupported}>
                <NoPasskeyHelp lead="Getting back in by email or authenticator app ends with adding a passkey, and this browser can't add one." />
              </Show>
            </>
          ),
        })}
      </Show>

      <Show when={view() === "code"}>
        <form onSubmit={submitRecoveryCode} class="flex flex-col">
          {step({
            action: (
              <Button
                ref={(el: HTMLButtonElement) => (submitButton = el)}
                type="submit"
                {...stepAction(props.host)}
                busy={busy()}
                disabled={
                  !busy() &&
                  (!identifier().trim() || !code().trim() || (turnstileOn() && !turnstileToken()))
                }
              >
                {busy() ? "Signing in…" : "Sign in with recovery code"}
              </Button>
            ),
            links: backLink("Back", () => restart("code")),
            children: (
              <>
                <p class={line}>
                  Enter your email or @handle plus one of your saved recovery codes. All other
                  signed-in sessions will be revoked.
                </p>
                <Field labelTreatment="plain" label="Email or @handle" hint={IDENTIFIER_HINT}>
                  {(field) => (
                    <Input
                      autocomplete="username"
                      autocapitalize="none"
                      spellcheck="false"
                      data-step-focus
                      value={identifier()}
                      onInput={(e) => typed(setIdentifier)(e.currentTarget.value)}
                      required
                      {...tie(field)}
                    />
                  )}
                </Field>
                <Field labelTreatment="plain" label="Recovery code">
                  {(field) => (
                    <Input
                      ref={(el: HTMLInputElement) => (codeInput = el)}
                      face="code"
                      autocomplete="one-time-code"
                      autocapitalize="none"
                      spellcheck="false"
                      placeholder="xxxx-xxxx-xxxx-xxxx-…"
                      value={code()}
                      onInput={(e) => typed(setCode)(e.currentTarget.value)}
                      required
                      {...tie(field)}
                    />
                  )}
                </Field>
                <TurnstileWidget
                  siteKey={props.turnstileSiteKey}
                  theme={props.turnstileTheme}
                  onToken={setTurnstileToken}
                  onReady={(c) => (resetTurnstile = c.reset)}
                />
                {errorLine()}
              </>
            ),
          })}
        </form>
      </Show>

      <Show when={view() === "email-identify"}>
        <form onSubmit={sendEmailLink} class="flex flex-col">
          {step({
            action: (
              <Button
                ref={(el: HTMLButtonElement) => (submitButton = el)}
                type="submit"
                {...stepAction(props.host)}
                busy={busy()}
                disabled={!busy() && (!email().trim() || (turnstileOn() && !turnstileToken()))}
              >
                {busy() ? "Sending…" : "Send the link"}
              </Button>
            ),
            links: backLink("Back", () => restart("email")),
            children: (
              <>
                <p class={line}>
                  We'll send a link to the address on the account. Open it on any device to get back
                  in here.
                </p>
                <Field labelTreatment="plain" label="Email address on the account">
                  {(field) => (
                    <Input
                      type="email"
                      autocomplete="email"
                      autocapitalize="none"
                      spellcheck="false"
                      data-step-focus
                      value={email()}
                      onInput={(e) => typed(setEmail)(e.currentTarget.value)}
                      required
                      {...tie(field)}
                    />
                  )}
                </Field>
                <TurnstileWidget
                  siteKey={props.turnstileSiteKey}
                  theme={props.turnstileTheme}
                  onToken={setTurnstileToken}
                  onReady={(c) => (resetTurnstile = c.reset)}
                />
                {errorLine()}
              </>
            ),
          })}
        </form>
      </Show>

      <Show when={view() === "email-verify"}>
        {step({
          links: backLink("Back", () => restart("email")),
          children: (
            <CheckEmailView
              purpose="recovery"
              productName={props.productName}
              email={waiting()?.email}
              status={linkStatus()}
              errorMessage={linkError()}
              pairingCode={pairingCode()}
              resendWaitSeconds={RESEND_WAIT_SECONDS}
              linkLimit={LINK_SENDS_PER_REQUEST}
              onResend={resendLink}
              onChangeEmail={backToIdentify}
            />
          ),
        })}
      </Show>

      <Show when={view() === "totp"}>
        {step({
          action: (
            <Button
              ref={(el: HTMLButtonElement) => (submitButton = el)}
              {...stepAction(props.host)}
              onClick={verifyTotpCode}
              busy={busy()}
              disabled={
                !busy() &&
                (!identifier().trim() ||
                  code().length !== 6 ||
                  (turnstileOn() && !turnstileToken()))
              }
            >
              {busy() ? "Checking…" : "Continue"}
            </Button>
          ),
          links: backLink("Back", () => restart("totp")),
          children: (
            <>
              <p class={line}>
                Enter your email or @handle, then the current code from your authenticator app.
              </p>
              <Field labelTreatment="plain" label="Email or @handle" hint={IDENTIFIER_HINT}>
                {(field) => (
                  <Input
                    autocomplete="username"
                    autocapitalize="none"
                    spellcheck="false"
                    data-step-focus
                    value={identifier()}
                    onInput={(e) => typed(setIdentifier)(e.currentTarget.value)}
                    required
                    {...tie(field)}
                  />
                )}
              </Field>
              <div class="flex flex-col gap-1.5" ref={totpRow}>
                <span class={labelVariants()} id={totpCodeLabelId}>
                  Code from your authenticator app
                </span>
                <OtpInput value={code()} onChange={typed(setCode)} {...codeRow(totpCodeLabelId)} />
              </div>
              <TurnstileWidget
                siteKey={props.turnstileSiteKey}
                theme={props.turnstileTheme}
                onToken={setTurnstileToken}
                onReady={(c) => (resetTurnstile = c.reset)}
              />
              {errorLine()}
            </>
          ),
        })}
      </Show>

      <Show when={view() === "enrol" && !leaving()}>
        {step({
          action: (
            <Button {...stepAction(props.host)} onClick={enrolPasskey} busy={busy()}>
              {busy() ? "Waiting for your passkey…" : error() ? "Try again" : "Add a passkey"}
            </Button>
          ),
          links: <Show when={error()}>{backLink("Start again", startAgain)}</Show>,
          children: (
            <>
              <h3 tabindex="-1" data-step-focus class={stepHeading}>
                Add a passkey to get back in
              </h3>
              <p class={line}>
                You're in a <strong>recovery session</strong>. It can do one thing — add a passkey
                to this account — and it's short-lived, so do it now. Every other session on the
                account has been signed out.
              </p>
              {errorLine()}
            </>
          ),
        })}
      </Show>

      <Show when={view() === "enrol" && leaving()}>
        <ViewStep
          host={props.host}
          onCancel={dismiss()}
          cancelDescribedBy={`${leaveQuestionId} ${leaveLineId}`}
          action={
            <Button {...stepAction(props.host)} onClick={leave}>
              Leave
            </Button>
          }
        >
          <h3 id={leaveQuestionId} class="text-ui-ink text-ui-base font-medium">
            Leave without a passkey?
          </h3>
          <p id={leaveLineId} class={line}>
            To get back in, you'll need to prove it's you again.
          </p>
        </ViewStep>
      </Show>

      <Show when={view() === "enrolled"}>
        {step({
          action: (
            <Button {...stepAction(props.host)} onClick={() => props.onCancel?.(signInAs())}>
              Sign in with your new passkey
            </Button>
          ),
          children: (
            <>
              <h3 tabindex="-1" data-step-focus class={stepHeading}>
                {PASSKEY_ADDED_HEADING}
              </h3>
              <p class={line}>{PASSKEY_ADDED_LINE}</p>
            </>
          ),
        })}
      </Show>

      <Show when={view() === "expired"}>
        {step({
          action: (
            <Button {...stepAction(props.host)} onClick={() => restart()}>
              Start again
            </Button>
          ),
          children: (
            <>
              <h3 tabindex="-1" data-step-focus class={stepHeading}>
                That recovery session timed out
              </h3>
              <p class={line}>
                Recovery sessions are deliberately short. Nothing has gone wrong and your account is
                fine — start again and you'll get a fresh one.
              </p>
            </>
          ),
        })}
      </Show>
    </div>
  );
}

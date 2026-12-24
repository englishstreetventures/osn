import {
  describeAuthError,
  type StepUpClient,
  type StepUpEmailRequest,
  type StepUpPurpose,
  type StepUpToken,
  type TotpClient,
} from "@osn/client";
import { epochMilliseconds } from "@shared/temporal/now";
import { Button } from "@shared/ui/ui/button";
import { Dialog, DialogContent, DialogDescription } from "@shared/ui/ui/dialog";
import { labelVariants } from "@shared/ui/ui/label";
import { Notice } from "@shared/ui/ui/notice";
import { OtpInput } from "@shared/ui/ui/otp-input";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/browser";
import {
  createMemo,
  createSignal,
  createUniqueId,
  flush,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { CheckEmailView, type CheckEmailStatus } from "./CheckEmailView";
import {
  describedBy,
  fieldError,
  inputError,
  plainError,
  statusOf,
  type FieldError,
} from "./error-lines";
import { createLinkPoll, type LinkPollStep } from "./link-poll";
import { describePasskeyError } from "./passkey-errors";
import { forgetStoredStepUpWait, storedStepUpWait, writeStoredStepUpWait } from "./pending-step-up";
import { StepLink, stepAction, ViewStep } from "./ViewParts";

/**
 * Runs the browser-side WebAuthn assertion and resolves with the signed
 * assertion — the exact JSON `@simplewebauthn/browser`'s `startAuthentication`
 * produces, which the OSN API expects verbatim at
 * `/step-up/passkey/complete`. Nothing in `@osn/auth-ui` reads a field off it; it
 * is forwarded whole.
 *
 * The ceremony itself stays caller-side (this package imports the response
 * types, not the runtime) so hosts can wire their own WebAuthn wrapper.
 *
 * `options` is the standard lib.dom `PublicKeyCredentialRequestOptionsJSON`,
 * exactly what `StepUpClient.passkeyBegin` resolves with. Nothing in `@osn/auth-ui`
 * reads a field off it — it is forwarded whole — but naming the shape keeps
 * every host from asserting its way out of `unknown` at the call site.
 */
export type RunPasskeyCeremony = (
  options: PublicKeyCredentialRequestOptionsJSON,
) => Promise<AuthenticationResponseJSON>;

/**
 * Enrolment counterpart of {@link RunPasskeyCeremony}: runs the WebAuthn
 * attestation ceremony and resolves with the attestation JSON
 * `startRegistration` produces, forwarded whole to `/passkeys/register/complete`.
 */
export type RunPasskeyRegistration = (
  options: PublicKeyCredentialCreationOptionsJSON,
) => Promise<RegistrationResponseJSON>;

const PURPOSE_FACTORS = {
  recovery_generate: { email: true, totp: true },
  security_event_ack: { email: true, totp: true },
  account_delete: { email: true, totp: true },
  account_export: { email: true, totp: true },
  account_restore: { email: true, totp: true },
  pulse_app_delete: { email: false, totp: false },
  zap_app_delete: { email: false, totp: false },
  cire_app_delete: { email: false, totp: false },
  passkey_register: { email: true, totp: true },
  totp_enroll: { email: true, totp: true },
  totp_disable: { email: true, totp: true },
  cross_device_approve: { email: false, totp: false },
  passkey_delete: { email: false, totp: false },
  email_change: { email: true, totp: false },
} satisfies Record<StepUpPurpose, { email: boolean; totp: boolean }>;

const RESEND_WAIT_SECONDS = 120;

const LIMIT_LINE =
  "We've sent all the links we can for this request. Use the newest one, or cancel and start again.";
const RESEND_FAILED_LINE = "We couldn't send a new link just now. Try again in a moment.";
const CONFIRMED_LINE = "You've confirmed it's you. Choose Continue to go on.";
const TOKEN_RAN_OUT_LINE = "That took too long. Confirm it's you again.";

/**
 * The step-up (sudo) ceremony, as a sheet: it asks for a fresh factor before a
 * gated action and hands the host a short-lived step-up token through
 * `onToken`. Three factors: passkey, a link emailed to the account's own
 * address, and an authenticator app. Which of them appear depends on the
 * ceremony (see {@link PURPOSE_FACTORS}) and on what the account has set up.
 *
 * It is open while mounted: a host mounts it when an action needs it and
 * removes it on `onToken` or `onCancel`. It is `@shared/ui`'s `Dialog` with
 * `presentation="sheet"`, a bottom sheet below `md` and a centred card above.
 *
 * Under its title, one line says why: the host's `warning` or `reason`, one
 * of which every host gives (`StepUpCause`).
 * The actions sit in its footer, Cancel first, then the step's one primary:
 * "Use passkey" on the factor list, Confirm on the code step, nothing on the
 * emailed link's wait. The other factors stay above the footer.
 *
 * The emailed link swaps the factors for `CheckEmailView` inside the sheet:
 * the number to type on the link's page, Resend, "Use another method" and
 * Cancel. The sheet polls until the link is confirmed, on this device or
 * another.
 *
 * The request and its claim secret, never the pairing number, are kept in the
 * tab's `sessionStorage` while it waits, so a reload or a tab the phone
 * discarded comes back to the same wait: the host mounts the sheet again when
 * `hasPendingStepUp` says so. They go when the link is confirmed or expires,
 * when the person goes back or closes the sheet, when the host takes the
 * sheet off the page, and at sign-out. A wait resumed this way hands nothing
 * over by itself: once the link is confirmed the sheet says so and waits for
 * Continue, since the person has pressed nothing on this page for the action
 * it commits. A token that has run out by then asks for a factor again.
 *
 * Focus goes back, as it closes, to the element that had it when it opened.
 * One its host disabled meanwhile gets it once the outcome is handed over and
 * the host has enabled it again. If that element has left the page, the sheet
 * leaves focus alone and the host places it.
 */
export interface StepUpDialogOptions {
  client: StepUpClient;
  /**
   * Receives the step-up token, once, after the sheet has closed. The host
   * removes the sheet and goes on with the gated action.
   */
  onToken: (token: StepUpToken) => void;
  /**
   * Called, once, after the sheet has closed without a token: Cancel, Escape
   * or a press outside it.
   */
  onCancel: () => void;
  /** Executes the browser-side WebAuthn assertion. */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /**
   * TOTP client, for the "enter a code from your authenticator app" factor.
   * Omit it and that factor is never offered.
   *
   * The sheet asks `GET /totp/status` itself rather than taking a boolean,
   * so a host cannot wire the client and the flag inconsistently and end up
   * offering a factor the account has not set up. A failed status read leaves
   * the factor hidden and never blocks the other two.
   */
  totpClient?: TotpClient;
  /**
   * **The host cannot deliver mail**: suppress the emailed-link factor and
   * drive the passkey ceremony directly. With this set the sheet auto-starts
   * the passkey ceremony on mount and offers a retry on failure — unless a
   * `warning` is given: then the sheet shows its factors and waits for a
   * press, so the warning is read before the browser's prompt covers it.
   *
   * It suppresses the emailed link and **nothing else**. An authenticator app
   * needs no delivery, so it cannot fail the way this prop exists to prevent,
   * and it stays on offer wherever the ceremony and the account allow it —
   * which is why the name is not the whole story and this paragraph is here.
   * Where no authenticator is enrolled the sheet really is passkey-only, the
   * state the name was written for.
   *
   * @see wiki/osn/passkey-primary.md — the settled meaning, and why the
   * prop was not renamed.
   */
  passkeyOnly?: boolean;
  /**
   * The sheet's title, which names it. Defaults to "Confirm it's you". Where
   * a destructive action leads here, the title names the action ("Remove
   * Device passkey?") and `warning` says what it costs.
   */
  title?: string;
  /**
   * Ceremony the minted token is for. Endpoints that name a purpose reject
   * tokens minted for a different one, so a token this sheet produces for
   * one action can't be replayed at another. The emailed link is fixed to one
   * purpose when it is sent, so without a purpose it is not offered.
   */
  purpose?: StepUpPurpose;
  /**
   * The active profile. An emailed link's wait is stored under it and resumes
   * only for it; every host that has a session passes it.
   */
  profileId?: string;
}

/**
 * Why the sheet asks, which every host says: a `reason`, or before a
 * destructive action a `warning`. The type refuses a host that gives neither;
 * each host passes a whole sentence, never an empty string, which would leave
 * the sheet with its title alone.
 */
export type StepUpCause =
  | {
      /**
       * Why the sheet is asking, as the whole sentence the sheet shows under
       * its title: "To generate recovery codes, confirm it's you." It is the
       * sheet's description, printed as given. Not shown when a `warning` is
       * given, which is then the one line.
       */
      reason: string;
      warning?: string;
    }
  | {
      reason?: string;
      /**
       * What a destructive action costs, as the one line under the title
       * ("You'll need another credential to sign in. Confirm it's you to
       * remove it."). The sheet's description: a screen reader hears it as
       * the sheet opens. There is no red button: the factor the person picks
       * commits the action.
       */
      warning: string;
    };

export type StepUpDialogProps = StepUpDialogOptions & StepUpCause;

type Mode = "choose" | "passkey" | "email" | "totp" | "confirmed";

export function StepUpDialog(props: StepUpDialogProps) {
  const opener =
    typeof document !== "undefined" &&
    document.activeElement instanceof HTMLElement &&
    document.activeElement !== document.body
      ? document.activeElement
      : null;

  const factors = () =>
    props.purpose === undefined ? { email: false, totp: true } : PURPOSE_FACTORS[props.purpose];
  const emailOffered = () => factors().email && !props.passkeyOnly;

  const resumed =
    props.purpose !== undefined && emailOffered()
      ? storedStepUpWait(props.purpose, props.profileId)
      : null;

  const autoStart = () => props.passkeyOnly && !props.warning;
  const start = (): Mode => (autoStart() ? "passkey" : "choose");
  const [mode, setMode] = createSignal<Mode>(resumed ? "email" : start());
  const [code, setCode] = createSignal("");
  const [waiting, setWaiting] = createSignal<"passkey" | "emailBegin" | "totp" | null>(null);
  const busy = () => waiting() !== null;
  const [error, setError] = createSignal<FieldError | null>(null);
  const errorId = createUniqueId();
  const codeLabelId = createUniqueId();
  const onCodeStep = () => mode() === "totp";

  const [link, setLink] = createSignal<StepUpEmailRequest | null>(
    resumed ? { ...resumed, pairingCode: "" } : null,
  );
  const [pairingCode, setPairingCode] = createSignal<string | undefined>(undefined);
  const [linkStatus, setLinkStatus] = createSignal<CheckEmailStatus>("waiting");
  const [linkError, setLinkError] = createSignal<string | undefined>(undefined);
  const linkPoll = createLinkPoll(pollLink);
  let emailRun = 0;
  let waitId = resumed?.requestId ?? null;
  let fromStorage = resumed !== null;
  let held: { token: StepUpToken; until: number } | null = null;

  const [open, setOpen] = createSignal(true);
  const closing = () => !open();
  let outcome: (() => void) | undefined;
  let disposed = false;
  let refocus = false;
  onCleanup(() => {
    disposed = true;
    held = null;
    forgetWait();
  });

  function forgetWait() {
    if (waitId !== null) forgetStoredStepUpWait(waitId);
    waitId = null;
  }

  let passkeyFactor: HTMLButtonElement | undefined;
  let emailFactor: HTMLButtonElement | undefined;
  let totpFactor: HTMLButtonElement | undefined;

  const totp = createMemo<Awaited<ReturnType<TotpClient["status"]>> | null | undefined>(
    () => {
      const client = props.totpClient;
      if (!client) return undefined;
      return client.status().catch(() => null);
    },
    { loadingValue: undefined },
  );
  const totpOffered = () => factors().totp && totp()?.enrolled === true;

  onSettled(() => {
    if (resumed) linkPoll.now();
    else if (autoStart()) void startPasskey();
  });

  function endEmailWait() {
    emailRun += 1;
    linkPoll.stop();
    forgetWait();
    fromStorage = false;
    held = null;
    setLink(null);
    setPairingCode(undefined);
    setLinkError(undefined);
    setLinkStatus("waiting");
  }

  function close(deliver: () => void) {
    if (outcome) return;
    outcome = deliver;
    endEmailWait();
    setOpen(false);
    flush();
    if (!opener?.isConnected) return;
    if (opener.matches(":disabled")) refocus = true;
    else opener.focus();
  }

  function handOver() {
    const deliver = outcome;
    if (!deliver || disposed) return;
    outcome = () => {};
    deliver();
    if (!refocus) return;
    refocus = false;
    flush();
    const active = document.activeElement;
    if (!opener?.isConnected || opener.matches(":disabled")) return;
    if (active === null || active === document.body) opener.focus();
  }

  function cancel() {
    if (busy() || closing()) return;
    close(props.onCancel);
  }

  function goBack() {
    if (busy() || closing()) return;
    const left = mode();
    endEmailWait();
    setCode("");
    setError(null);
    setMode(start());
    flush();
    (left === "email" ? emailFactor : left === "totp" ? totpFactor : passkeyFactor)?.focus();
  }

  async function startPasskey() {
    if (busy() || closing()) return;
    if (!props.runPasskeyCeremony) {
      setError(plainError("A passkey can't be used here."));
      return;
    }
    setWaiting("passkey");
    setError(null);
    try {
      const begin = await props.client.passkeyBegin();
      const assertion = await props.runPasskeyCeremony(begin.options);
      const token = await props.client.passkeyComplete({
        assertion,
        purpose: props.purpose,
      });
      close(() => props.onToken(token));
    } catch (e) {
      setError(plainError(describePasskeyError(e, "authentication")));
    } finally {
      setWaiting(null);
    }
  }

  async function sendLink(purpose: StepUpPurpose, run: number): Promise<boolean> {
    const begun = await props.client.emailBegin({ purpose });
    if (disposed || run !== emailRun) return false;
    setLink(begun);
    setPairingCode(begun.pairingCode);
    setLinkError(undefined);
    setLinkStatus("waiting");
    const base = {
      requestId: begun.requestId,
      claimSecret: begun.claimSecret,
      purpose,
      expiresAt: begun.expiresAt,
    };
    waitId = begun.requestId;
    fromStorage = false;
    writeStoredStepUpWait(
      props.profileId === undefined ? base : { ...base, profileId: props.profileId },
    );
    linkPoll.start();
    return true;
  }

  async function startEmail() {
    const purpose = props.purpose;
    if (busy() || closing() || purpose === undefined) return;
    setWaiting("emailBegin");
    setError(null);
    emailRun += 1;
    try {
      if (await sendLink(purpose, emailRun)) setMode("email");
    } catch (e) {
      setError(plainError(describeAuthError(e)));
    } finally {
      setWaiting(null);
    }
  }

  async function pollLink(): Promise<LinkPollStep> {
    const request = link();
    if (!request) return "stop";
    const answer = await props.client.emailStatus({
      requestId: request.requestId,
      claimSecret: request.claimSecret,
    });
    if (disposed || link() !== request) return "stop";
    if (answer.status === "complete") {
      if (fromStorage) holdToken(answer.token);
      else close(() => props.onToken(answer.token));
      return "stop";
    }
    if (answer.status === "pending") {
      if (answer.pairingCode !== undefined) setPairingCode(answer.pairingCode);
      return "wait";
    }
    forgetWait();
    setLinkStatus("expired");
    return "stop";
  }

  function holdToken(token: StepUpToken) {
    forgetWait();
    held = { token, until: epochMilliseconds() + token.expiresIn * 1000 };
    setMode("confirmed");
  }

  function handOverHeld() {
    if (closing() || !held) return;
    const { token, until } = held;
    if (epochMilliseconds() < until) {
      close(() => props.onToken(token));
      return;
    }
    endEmailWait();
    setError(plainError(TOKEN_RAN_OUT_LINE));
    setMode(start());
    flush();
    passkeyFactor?.focus();
  }

  async function resendLink() {
    const request = link();
    const purpose = props.purpose;
    const run = emailRun;
    if (!request || purpose === undefined || closing()) return;
    if (linkStatus() === "expired") {
      try {
        await sendLink(purpose, run);
      } catch (err) {
        if (run !== emailRun) return;
        setLinkError(RESEND_FAILED_LINE);
        setLinkStatus("error");
        throw err;
      }
      return;
    }
    setLinkStatus("waiting");
    setLinkError(undefined);
    let answer: { status: "sent" | "limit" | "expired" };
    try {
      answer = await props.client.emailResend({
        requestId: request.requestId,
        claimSecret: request.claimSecret,
      });
    } catch (err) {
      if (run !== emailRun) return;
      setLinkError(RESEND_FAILED_LINE);
      setLinkStatus("error");
      throw err;
    }
    if (disposed || run !== emailRun) return;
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
    forgetWait();
    setLinkStatus("expired");
    throw new Error("The link expired");
  }

  function startTotp() {
    if (busy() || closing()) return;
    setError(null);
    setCode("");
    setMode("totp");
  }

  async function completeTotp() {
    if (busy() || closing()) return;
    if (code().length !== 6) {
      setError(inputError("Enter the 6-digit code."));
      return;
    }
    setWaiting("totp");
    setError(null);
    try {
      const token = await props.client.totpComplete({
        code: code(),
        purpose: props.purpose,
      });
      close(() => props.onToken(token));
    } catch (e) {
      if (statusOf(e) === 0) setCode("");
      setError(fieldError(describeAuthError(e, "code"), e));
    } finally {
      setWaiting(null);
    }
  }

  const firstFocus = () => (passkeyFactor?.isConnected ? passkeyFactor : null);

  const errorLine = () => (
    <Show when={error()}>
      {(line) => (
        <Notice tone="danger" size="inline" alert id={errorId}>
          {line().text}
        </Notice>
      )}
    </Show>
  );
  const codeRow = (label: string) => (
    <div class="flex flex-col gap-1.5">
      <span class={labelVariants()} id={codeLabelId}>
        {label}
      </span>
      <OtpInput
        value={code()}
        onChange={setCode}
        status={error()?.invalid ? "error" : busy() ? "verifying" : "idle"}
        autofocus
        aria-labelledby={codeLabelId}
        aria-describedby={describedBy(error() && errorId)}
      />
      {errorLine()}
    </div>
  );

  const anotherMethod = () => (
    <StepLink host="dialog" onClick={goBack} disabled={busy()}>
      Use another method
    </StepLink>
  );

  const line = () => props.warning || props.reason;

  const action = () => (
    <Switch>
      <Match when={mode() === "choose" || mode() === "passkey"}>
        <Button
          ref={passkeyFactor}
          {...stepAction("dialog")}
          onClick={startPasskey}
          busy={waiting() === "passkey"}
          disabled={busy() && waiting() !== "passkey"}
        >
          {waiting() === "passkey"
            ? "Waiting for your passkey…"
            : mode() === "passkey" && error() && props.runPasskeyCeremony
              ? "Try again"
              : "Use passkey"}
        </Button>
      </Match>
      <Match when={mode() === "totp"}>
        <Button {...stepAction("dialog")} onClick={completeTotp} busy={busy()}>
          {busy() ? "Checking…" : "Confirm"}
        </Button>
      </Match>
      <Match when={mode() === "confirmed"}>
        <Button {...stepAction("dialog")} onClick={handOverHeld}>
          Continue
        </Button>
      </Match>
    </Switch>
  );

  return (
    <Dialog
      open={open()}
      onOpenChange={(next) => {
        if (!next) cancel();
      }}
      onOpenChangeComplete={(next) => {
        if (!next) queueMicrotask(handOver);
      }}
      dismissible={!busy()}
    >
      <DialogContent
        presentation="sheet"
        class="md:max-w-sm"
        initialFocus={resumed ? "none" : firstFocus}
        finalFocus="none"
      >
        <AuthHeader host="dialog" title={props.title ?? "Confirm it's you"} />
        <div class="flex flex-col" inert={closing() || undefined}>
          <ViewStep
            host="dialog"
            onCancel={cancel}
            cancelDisabled={busy()}
            action={action()}
            links={<Show when={mode() === "email" || mode() === "totp"}>{anotherMethod()}</Show>}
          >
            <Show when={line()}>
              {(text) => (
                <DialogDescription>
                  <span class="wrap-anywhere">{text()}</span>
                </DialogDescription>
              )}
            </Show>
            <Show when={!onCodeStep()}>{errorLine()}</Show>
            <Show
              when={
                (mode() === "choose" || mode() === "passkey") && (emailOffered() || totpOffered())
              }
            >
              <div class="flex flex-col gap-2">
                <Show when={emailOffered()}>
                  <Button
                    ref={emailFactor}
                    variant="outline"
                    class="max-md:h-10"
                    onClick={startEmail}
                    busy={waiting() === "emailBegin"}
                    disabled={busy() && waiting() !== "emailBegin"}
                  >
                    {waiting() === "emailBegin"
                      ? "Sending…"
                      : props.purpose === "email_change"
                        ? "Email a link to my current address"
                        : "Email me a link"}
                  </Button>
                </Show>
                <Show when={totpOffered()}>
                  <Button
                    ref={totpFactor}
                    variant="outline"
                    class="max-md:h-10"
                    onClick={startTotp}
                    disabled={busy()}
                  >
                    Use your authenticator app
                  </Button>
                </Show>
              </div>
            </Show>
            <Show when={mode() === "email"}>
              <CheckEmailView
                purpose="step-up"
                addressLabel={
                  props.purpose === "email_change" ? "your current email address" : undefined
                }
                status={linkStatus()}
                errorMessage={linkError()}
                pairingCode={pairingCode()}
                resendWaitSeconds={RESEND_WAIT_SECONDS}
                onResend={resendLink}
              />
            </Show>
            <Show when={mode() === "confirmed"}>
              <p
                ref={(said) => queueMicrotask(() => said.focus())}
                tabindex="-1"
                class="text-ui-sm leading-ui-snug text-ui-ink-secondary focus:outline-none"
              >
                {CONFIRMED_LINE}
              </p>
            </Show>
            <Show when={mode() === "totp"}>{codeRow("Code from your authenticator app")}</Show>
          </ViewStep>
        </div>
      </DialogContent>
    </Dialog>
  );
}

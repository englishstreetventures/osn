import {
  describeAuthError,
  extractJwtSub,
  isRestrictedToken,
  type HeldSession,
  type EmailVerificationNonce,
  type PreviousRegistration,
  type RegistrationClient,
  type RegistrationStatus,
} from "@osn/client";
import { useAuth } from "@osn/client/solid";
import { toast } from "@shared/toast";
import { Button, buttonVariants } from "@shared/ui/ui/button";
import { Field } from "@shared/ui/ui/field";
import { InfoPopover } from "@shared/ui/ui/info-popover";
import { Input } from "@shared/ui/ui/input";
import { Label } from "@shared/ui/ui/label";
import { Notice } from "@shared/ui/ui/notice";
import { UsernameInput } from "@shared/ui/ui/username-input";
import { browserSupportsWebAuthn, startRegistration } from "@simplewebauthn/browser";
import {
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  Show,
  onCleanup,
  onSettled,
} from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { CheckEmailView, type CheckEmailStatus } from "./CheckEmailView";
import { describedBy } from "./error-lines";
import { HANDLE_HINT, HANDLE_TOO_LONG } from "./handle-copy";
import { describePasskeyError } from "./passkey-errors";
import {
  clearLive,
  forgetDraft,
  forgetEnrolling,
  forgetPrevious,
  keepEnrolling,
  keepPrevious,
  PENDING_KEY,
  PREVIOUS_KEY,
  readLive,
  storedDraft,
  storedEnrolling,
  storedPrevious,
  storedWaiting,
  writeDraft,
  writeLive,
  writeStored,
  type Waiting,
} from "./pending-sign-up";
import { clearPendingWaits } from "./pending-waits";
import { TurnstileWidget, turnstileEnabled } from "./TurnstileWidget";
import {
  NoPasskeyHelp,
  PASSKEY_ADDED_HEADING as ADDED_HEADING,
  PASSKEY_ADDED_LINE as ADDED_LINE,
  stepAction,
  SwitchLine,
  ViewStep,
} from "./ViewParts";

type Step = "details" | "verify" | "passkey" | "ran-out" | "added" | "done";

class Ended extends Error {}
class AlreadyIn extends Error {
  constructor(readonly session: HeldSession["session"]) {
    super("The account's session is an ordinary one");
  }
}

function sessionRefused(err: unknown): boolean {
  return (err as { refused?: unknown } | null)?.refused === true;
}

const POLL_FIRST_MS = 2_000;
const POLL_GROWTH = 1.5;
const POLL_MAX_MS = 10_000;

const LIMIT_LINE =
  "We've sent all the links we can for this sign-up. Use the newest one, or go back and start again.";
const CONFLICT_LINE = "That handle was taken while you waited. Choose another.";

const COUNTDOWN_BOX = "inline-grid tabular-nums";
const COUNTDOWN_CELL = "col-start-1 row-start-1";
const BIRTHDATE_FUTURE = "That date is in the future. Enter your date of birth.";
const BIRTHDATE_EARLY = "Check the year. That date is more than 120 years ago.";
const OLDEST_YEARS = 120;
const RAN_OUT_HEADING = "This sign-up ran out of time";
const RAN_OUT_LINE =
  "Your account is saved, but it has no passkey yet. Sign in, choose “Lost your passkey?”, and confirm your email to add one.";
const NOT_SIGNED_IN_LINE = "Your passkey is added, but we couldn't sign you in. Try again.";
const SEND_WAIT_MS = 60_000;
const ENROLMENT_WINDOW_MS = 15 * 60_000;

const HANDLE_RE = /^[a-z0-9_]{1,30}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BIRTHDATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const MIN_AGE_YEARS = 13;

function localDate(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function statusOf(err: unknown): number | undefined {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" ? status : undefined;
}

function refused(err: unknown): boolean {
  const status = (err as { status?: unknown } | null)?.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429;
}

function ageInYears(birthdate: string): number {
  const b = new Date(`${birthdate}T00:00:00.000Z`);
  if (Number.isNaN(b.getTime())) return Number.NaN;
  const now = new Date();
  let age = now.getUTCFullYear() - b.getUTCFullYear();
  const monthDelta = now.getUTCMonth() - b.getUTCMonth();
  if (monthDelta < 0 || (monthDelta === 0 && now.getUTCDate() < b.getUTCDate())) age -= 1;
  return age;
}

interface RegisterBaseProps {
  client: RegistrationClient;
  /**
   * Fired once the account exists and its first passkey is enrolled — i.e.
   * the session is fully usable. Consumers that own navigation (e.g. a
   * standalone login page) redirect here; consumers that react to
   * `session()` directly can omit it.
   */
  onSuccess?: () => void;
  /**
   * Cloudflare Turnstile sitekey (public, build-time). When provided, the
   * "details" step renders the Turnstile challenge and gates "Send verification
   * link" on it (the token rides on `/register/begin`). Omitted/blank ⇒ no
   * widget, no gate (key-optional — matches osn-api skipping siteverify).
   */
  turnstileSiteKey?: string;
  /** Colour scheme of the Turnstile challenge: the host's theme, else the device's (`"auto"`). */
  turnstileTheme?: "light" | "dark" | "auto";
  /** Product name shown in this dialog's copy — e.g. "Musubi". */
  productName: string;
  /**
   * The host's own terms of service and privacy notice. The details step says
   * that creating an account agrees to the first and acknowledges the second,
   * linking each in a tab of its own so the form keeps what was typed.
   */
  legal: { termsHref: string; privacyHref: string };
  /**
   * Takes the person to the host's sign-in. Given, the details step ends with
   * "Already have an account? Sign in", and so does the wait on the emailed
   * link, which leaves its request as Cancel does. A page whose Cancel already goes to
   * sign-in (`cancelLabel`) leaves it out.
   */
  onSignIn?: () => void;
}

/**
 * What the view is mounted in, and where Cancel goes. See `AuthHeader`.
 *
 * - `"dialog"`: inside `@shared/ui`'s `Dialog`, whose name its title becomes.
 *   Cancel is the footer's, first beside each step's action, and reads
 *   "Cancel". It ends a sign-up link's wait, then calls `onCancel`, and
 *   closes nothing itself; Escape and a press outside are the host's
 *   `onOpenChange`.
 * - `"page"`: on a page such as `/authorize`, with no padding at the sides.
 *   Cancel sits at the title row's end, in the page's words where going back
 *   means something else, such as "Sign in instead" (`cancelLabel`).
 */
export type RegisterProps = RegisterBaseProps &
  (
    | { host: "dialog"; /** Called by Cancel. */ onCancel: () => void }
    | { host: "page"; /** Called by Cancel. */ onCancel: () => void; cancelLabel?: string }
  );

export function Register(props: RegisterProps) {
  const { adoptSession, refreshHeldSession } = useAuth();
  const client = props.client;
  const webauthnSupported = browserSupportsWebAuthn();

  const resumed = storedWaiting();
  const enrolment = resumed ? null : storedEnrolling();
  const draft = storedDraft();
  const [step, setStep] = createSignal<Step>(
    resumed ? "verify" : enrolment ? "passkey" : "details",
  );
  const [email, setEmail] = createSignal(resumed?.email ?? draft.email);
  const [handle, setHandle] = createSignal(resumed?.handle ?? draft.handle);
  const [birthdate, setBirthdate] = createSignal(draft.birthdate);
  const [displayName, setDisplayName] = createSignal(draft.displayName);
  const [sending, setSending] = createSignal(false);
  const [resending, setResending] = createSignal(false);
  const [enrolling, setEnrolling] = createSignal(false);
  const [waiting, setWaitingSignal] = createSignal<Waiting | null>(resumed);
  let waitingOn: Waiting | null = resumed;
  function setWaiting(next: Waiting | null) {
    waitingOn = next;
    setWaitingSignal(next);
  }
  const [pairingCode, setPairingCode] = createSignal<string | undefined>(undefined);
  const [linkStatus, setLinkStatus] = createSignal<CheckEmailStatus>("waiting");
  const [linkError, setLinkError] = createSignal<string | undefined>(undefined);
  const [detailsError, setDetailsError] = createSignal<string | null>(null);
  const [handleTaken, setHandleTaken] = createSignal(false);
  const [profileId, setProfileId] = createSignal<string | null>(enrolment?.profileId ?? null);
  const [registered, setRegistered] = createSignal<string | null>(enrolment?.handle ?? null);
  const [accessToken, setAccessToken] = createSignal<string | null>(null);
  const [enrolled, setEnrolled] = createSignal(false);
  const [passkeyError, setPasskeyError] = createSignal<string | null>(null);
  const [emailLeft, setEmailLeft] = createSignal(false);
  const emailId = createUniqueId();
  const emailErrorId = createUniqueId();
  const birthdateErrorId = createUniqueId();
  const handleTakenId = createUniqueId();
  const agreementId = createUniqueId();
  const [turnstileToken, setTurnstileToken] = createSignal<string | null>(null);
  const turnstileOn = () => turnstileEnabled(props.turnstileSiteKey);
  let resetTurnstile: (() => void) | undefined;
  let handleField: HTMLInputElement | undefined;
  let sendButton: HTMLButtonElement | undefined;
  let detailsErrorLine: HTMLDivElement | undefined;
  const [verificationNonce, setVerificationNonce] = createSignal<EmailVerificationNonce | null>(
    null,
  );
  let verificationField: HTMLInputElement | undefined;
  let nonceRequest = 0;
  async function loadVerificationNonce() {
    const ask = client.emailVerificationNonce;
    const request = ++nonceRequest;
    setVerificationNonce(null);
    if (!ask) return;
    const minted = await ask.call(client).catch(() => null);
    if (request === nonceRequest && step() === "details") setVerificationNonce(minted);
  }
  createEffect(step, (current) => {
    if (current === "details") void loadVerificationNonce();
  });

  const emailUses = () =>
    `We email a link here to confirm the address — your ${props.productName} account is not created until you confirm it. It is also how you get back in if you lose every device with a passkey on it, so use an address you will still be reading in a year. Security notices come here too, such as a recovery code being created or used.`;

  const [handleStatus, setHandleStatus] = createSignal<
    "idle" | "checking" | "available" | "taken" | "invalid" | "error"
  >("idle");
  let handleTimer: ReturnType<typeof setTimeout> | null = null;
  let handleAbort: AbortController | null = null;
  onCleanup(() => {
    if (handleTimer) clearTimeout(handleTimer);
    handleAbort?.abort();
  });

  function onHandleInput(value: string) {
    const next = value.toLowerCase().replace(/[^a-z0-9_]/g, "");
    if (next !== handle()) setHandleTaken(false);
    setHandle(next);
    if (handleTimer) clearTimeout(handleTimer);
    if (!next) {
      setHandleStatus("idle");
      return;
    }
    if (!HANDLE_RE.test(next)) {
      setHandleStatus("invalid");
      return;
    }
    setHandleStatus("checking");
    handleTimer = setTimeout(async () => {
      handleAbort?.abort();
      const controller = new AbortController();
      handleAbort = controller;
      try {
        const { available } = await client.checkHandle(next, controller.signal);
        if (handle() !== next) return;
        setHandleStatus(available ? "available" : "taken");
      } catch {
        if (controller.signal.aborted || handle() !== next) return;
        setHandleStatus("error");
      }
    }, 300);
  }

  const today = new Date();
  const latestBirthdate = localDate(today);
  const earliestBirthdate = localDate(
    new Date(today.getFullYear() - OLDEST_YEARS, today.getMonth(), today.getDate()),
  );
  const birthdateProblem = (): "future" | "early" | "under-age" | null => {
    const value = birthdate();
    if (!BIRTHDATE_RE.test(value)) return null;
    if (value > latestBirthdate) return "future";
    if (value < earliestBirthdate) return "early";
    return ageInYears(value) >= MIN_AGE_YEARS ? null : "under-age";
  };
  const birthdateOk = () => BIRTHDATE_RE.test(birthdate()) && birthdateProblem() === null;
  const birthdateLine = () => {
    const problem = birthdateProblem();
    if (problem === "future") return BIRTHDATE_FUTURE;
    if (problem === "early") return BIRTHDATE_EARLY;
    if (problem === "under-age") return `${props.productName} is for users 13 and older`;
    return null;
  };
  const emailMalformed = () => emailLeft() && email() !== "" && !EMAIL_RE.test(email());

  const [sendWait, setSendWait] = createSignal(0);
  let sendDeadline = 0;
  let sendTimer: ReturnType<typeof setInterval> | undefined;
  function stopSendWait() {
    if (sendTimer !== undefined) clearInterval(sendTimer);
    sendTimer = undefined;
  }
  function tickSendWait() {
    const left = Math.max(0, Math.ceil((sendDeadline - Date.now()) / 1000));
    setSendWait(left);
    if (left === 0) stopSendWait();
  }
  function startSendWait() {
    stopSendWait();
    sendDeadline = Date.now() + SEND_WAIT_MS;
    tickSendWait();
    sendTimer = setInterval(tickSendWait, 1000);
  }
  onCleanup(stopSendWait);

  const detailsValid = () =>
    EMAIL_RE.test(email()) &&
    handleStatus() === "available" &&
    birthdateOk() &&
    (!turnstileOn() || turnstileToken() !== null);

  createEffect(
    () => ({
      current: step(),
      draftNow: {
        email: email(),
        handle: handle(),
        birthdate: birthdateOk() ? birthdate() : "",
        displayName: displayName(),
      },
    }),
    ({ current, draftNow }) => {
      if (current !== "details" && current !== "verify") return;
      writeDraft(draftNow);
    },
  );

  let pollTimer: ReturnType<typeof setTimeout> | undefined;
  let pollDelay = POLL_FIRST_MS;
  let polling = false;
  let disposed = false;

  function stopPolling() {
    if (pollTimer !== undefined) clearTimeout(pollTimer);
    pollTimer = undefined;
  }

  function schedulePoll(delay: number) {
    stopPolling();
    if (disposed || !waitingOn) return;
    pollTimer = setTimeout(() => {
      pollTimer = undefined;
      void pollNow();
    }, delay);
  }

  function startPolling() {
    pollDelay = POLL_FIRST_MS;
    schedulePoll(pollDelay);
  }

  async function pollNow() {
    const request = waitingOn;
    if (disposed || !request || polling) return;
    stopPolling();
    polling = true;
    let answer: RegistrationStatus | null = null;
    try {
      answer = await client.registrationStatus({
        requestId: request.requestId,
        claimSecret: request.claimSecret,
      });
    } catch {
    } finally {
      polling = false;
    }
    if (answer?.status === "complete") {
      if (disposed) handOver(answer, request.requestId);
      else finish(answer, request.requestId);
      return;
    }
    if (disposed) return;
    if (waitingOn !== request) return;
    if (answer === null) {
      pollDelay = POLL_MAX_MS;
      schedulePoll(pollDelay);
    } else if (answer.status === "pending") {
      if (answer.pairingCode !== undefined) setPairingCode(answer.pairingCode);
      pollDelay = Math.min(pollDelay * POLL_GROWTH, POLL_MAX_MS);
      schedulePoll(pollDelay);
    } else if (answer.status === "expired") {
      writeStored(PENDING_KEY, null);
      unshare(request.requestId);
      setLinkError(undefined);
      setLinkStatus("expired");
    } else {
      writeStored(PENDING_KEY, null);
      unshare(request.requestId);
      setWaiting(null);
      setDetailsError(null);
      setHandleTaken(true);
      setStep("details");
      onHandleInput(handle());
      flush();
      handleField?.focus();
    }
  }

  function pollOnReturn() {
    if (!waitingOn || linkStatus() === "expired") return;
    if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
    pollDelay = POLL_FIRST_MS;
    void pollNow();
  }

  onSettled(() => {
    readLive();
    if (step() === "details") {
      if (handle()) onHandleInput(handle());
      if (email()) setEmailLeft(true);
    }
    window.addEventListener("focus", pollOnReturn);
    document.addEventListener("visibilitychange", pollOnReturn);
    if (waitingOn) void pollNow();
  });
  onCleanup(() => {
    disposed = true;
    stopPolling();
    stopLiveTimer();
    window.removeEventListener("focus", pollOnReturn);
    document.removeEventListener("visibilitychange", pollOnReturn);
  });

  let liveTimer: ReturnType<typeof setTimeout> | undefined;
  let liveTimerFor: string | undefined;

  function stopLiveTimer() {
    if (liveTimer !== undefined) clearTimeout(liveTimer);
    liveTimer = undefined;
    liveTimerFor = undefined;
  }

  function shareLive(request: Waiting, over: "any" | "own") {
    const retireSecret = request.retireSecret;
    if (!retireSecret) return;
    const written = writeLive(
      { requestId: request.requestId, retireSecret, expiresAt: request.expiresAt },
      over,
    );
    if (!written || disposed) return;
    stopLiveTimer();
    liveTimerFor = request.requestId;
    liveTimer = setTimeout(
      () => {
        liveTimer = undefined;
        liveTimerFor = undefined;
        clearLive(request.requestId);
      },
      Math.max(0, request.expiresAt * 1000 - Date.now()),
    );
  }

  function unshare(requestId: string) {
    if (liveTimerFor === requestId) stopLiveTimer();
    clearLive(requestId);
  }

  function waitOn(request: Waiting, code: string) {
    setPairingCode(code);
    setWaiting(request);
    setLinkStatus("waiting");
    setLinkError(undefined);
    setStep("verify");
    writeStored(PENDING_KEY, request);
    startPolling();
  }

  function leaveRequest() {
    const request = waitingOn;
    stopPolling();
    setWaiting(null);
    setPairingCode(undefined);
    writeStored(PENDING_KEY, null);
    if (request) keepPrevious(request);
  }

  function backToDetails() {
    leaveRequest();
    setStep("details");
    if (handle()) onHandleInput(handle());
  }

  function cancel() {
    if (step() === "verify") leaveRequest();
    props.onCancel();
  }

  function goToSignIn() {
    leaveRequest();
    props.onSignIn?.();
  }

  const refusedPrevious = new Set<string>();

  function previousFor(typed: string): PreviousRegistration | null {
    const usable = (p: PreviousRegistration | null | undefined) =>
      p && !refusedPrevious.has(p.requestId) ? p : null;
    const left = storedPrevious();
    const live = readLive();
    const sameAsLeft = left?.email?.trim().toLowerCase() === typed.trim().toLowerCase();
    return (
      (sameAsLeft ? usable(left?.previous) : null) ??
      usable(live && { requestId: live.requestId, retireSecret: live.retireSecret }) ??
      usable(left?.previous)
    );
  }

  async function submitDetails(e: Event) {
    e.preventDefault();
    if (!detailsValid() || sending() || sendWait() > 0) return;
    setSending(true);
    setDetailsError(null);
    const typed = email();
    const previous = previousFor(typed);
    try {
      const input: Parameters<RegistrationClient["beginRegistration"]>[0] = {
        email: typed,
        handle: handle(),
        birthdate: birthdate(),
        displayName: displayName().trim() || undefined,
        turnstileToken: turnstileToken() ?? undefined,
      };
      if (previous) input.previous = previous;
      const nonce = verificationNonce();
      const verification = verificationField?.value ?? "";
      if (nonce && verification) {
        input.emailVerificationToken = verification;
        input.nonceSecret = nonce.nonceSecret;
      }
      let begun: Awaited<ReturnType<RegistrationClient["beginRegistration"]>>;
      try {
        begun = await spendingToken(() => client.beginRegistration(input));
      } finally {
        if (input.emailVerificationToken) void loadVerificationNonce();
      }
      if (previous) forgetPrevious(previous.requestId);
      if (input.emailVerificationToken) {
        const first = await client
          .registrationStatus({ requestId: begun.requestId, claimSecret: begun.claimSecret })
          .catch(() => null);
        if (first?.status === "complete") {
          finish(first, begun.requestId);
          return;
        }
      }
      const request: Waiting = {
        requestId: begun.requestId,
        claimSecret: begun.claimSecret,
        retireSecret: begun.retireSecret,
        expiresAt: begun.expiresAt,
        email: typed,
        handle: handle(),
      };
      waitOn(request, begun.pairingCode);
      shareLive(request, "any");
    } catch (err) {
      if (previous && refused(err)) {
        refusedPrevious.add(previous.requestId);
        forgetPrevious(previous.requestId);
      }
      setDetailsError(describeAuthError(err, "details"));
      if (statusOf(err) === 429) startSendWait();
    } finally {
      const held = document.activeElement === sendButton;
      setSending(false);
      flush();
      if (held && sendWait() > 0) detailsErrorLine?.focus();
    }
  }

  async function spendingToken<T>(call: () => Promise<T>): Promise<T> {
    try {
      const result = await call();
      setTurnstileToken(null);
      return result;
    } catch (err) {
      if (turnstileOn()) resetTurnstile?.();
      throw err;
    }
  }

  async function resendLink() {
    const request = waitingOn;
    if (!request) return;
    if (linkStatus() === "expired") {
      backToDetails();
      return;
    }
    setLinkStatus("waiting");
    setLinkError(undefined);
    let answer: { status: "sent" | "limit" | "expired" };
    setResending(true);
    try {
      answer = await client.resendRegistrationLink({
        requestId: request.requestId,
        claimSecret: request.claimSecret,
      });
    } catch (err) {
      setLinkError(describeAuthError(err));
      setLinkStatus("error");
      throw err;
    } finally {
      setResending(false);
    }
    if (answer.status === "sent") {
      startPolling();
      shareLive(request, "own");
      return;
    }
    if (answer.status === "limit") {
      setLinkError(LIMIT_LINE);
      setLinkStatus("error");
      throw new Error(LIMIT_LINE);
    }
    stopPolling();
    writeStored(PENDING_KEY, null);
    unshare(request.requestId);
    setLinkStatus("expired");
    throw new Error("The link expired");
  }

  function finish(done: Extract<RegistrationStatus, { status: "complete" }>, requestId: string) {
    stopPolling();
    setWaiting(null);
    setPairingCode(undefined);
    keepAccount(done, requestId);
    setProfileId(done.profileId);
    setAccessToken(done.session.accessToken);
    setRegistered(done.handle);
    setStep("passkey");
  }

  function keepAccount(
    done: Extract<RegistrationStatus, { status: "complete" }>,
    requestId: string,
  ) {
    writeStored(PENDING_KEY, null);
    writeStored(PREVIOUS_KEY, null);
    forgetDraft();
    clearLive(requestId);
    keepEnrolling({
      profileId: done.profileId,
      handle: done.handle,
      expiresAt: Date.now() + ENROLMENT_WINDOW_MS,
    });
  }

  function handOver(done: Extract<RegistrationStatus, { status: "complete" }>, requestId: string) {
    keepAccount(done, requestId);
  }

  async function enrolmentToken(fresh: boolean): Promise<string> {
    const held = fresh ? null : accessToken();
    if (held) return held;
    let renewed: Awaited<ReturnType<typeof refreshHeldSession>>;
    try {
      renewed = await refreshHeldSession();
    } catch (err) {
      throw sessionRefused(err) ? new Ended() : err;
    }
    const token = renewed.session.accessToken;
    if (extractJwtSub(token) !== profileId()) throw new Ended();
    if (!isRestrictedToken(token)) throw new AlreadyIn(renewed.session);
    setAccessToken(token);
    return token;
  }

  async function withEnrolmentToken<T>(call: (token: string) => Promise<T>): Promise<T> {
    const ended = (err: unknown) => (statusOf(err) === 409 ? new Ended() : err);
    try {
      return await call(await enrolmentToken(false));
    } catch (err) {
      if (statusOf(err) !== 401) throw ended(err);
    }
    try {
      return await call(await enrolmentToken(true));
    } catch (err) {
      throw statusOf(err) === 401 ? new Ended() : ended(err);
    }
  }

  async function enrollPasskey() {
    const id = profileId();
    const name = registered();
    if (!id || !name || enrolling()) return;
    setEnrolling(true);
    setPasskeyError(null);
    try {
      if (!enrolled()) {
        const options = (await withEnrolmentToken((token) =>
          client.passkeyRegisterBegin({ profileId: id, accessToken: token }),
        )) as Parameters<typeof startRegistration>[0]["optionsJSON"];
        const attestation = await startRegistration({ optionsJSON: options });
        await withEnrolmentToken((token) =>
          client.passkeyRegisterComplete({ profileId: id, accessToken: token, attestation }),
        );
        forgetEnrolling(id);
        setEnrolled(true);
      }
      await signIn(name);
    } catch (err) {
      if (err instanceof Ended) {
        forgetEnrolling(id);
        setAccessToken(null);
        setStep("ran-out");
      } else if (err instanceof AlreadyIn) {
        forgetEnrolling(id);
        await publish(err.session, name).catch(() => setStep("added"));
      } else if (enrolled()) {
        setPasskeyError(NOT_SIGNED_IN_LINE);
      } else {
        setPasskeyError(describePasskeyError(err, "registration"));
      }
    } finally {
      setEnrolling(false);
    }
  }

  async function signIn(name: string) {
    let renewed: Awaited<ReturnType<typeof refreshHeldSession>>;
    try {
      renewed = await refreshHeldSession();
    } catch (err) {
      if (!sessionRefused(err)) throw err;
      setStep("added");
      return;
    }
    const token = renewed.session.accessToken;
    if (isRestrictedToken(token) || extractJwtSub(token) !== profileId()) {
      setStep("added");
      return;
    }
    await publish(renewed.session, name);
  }

  async function publish(session: HeldSession["session"], name: string) {
    setAccessToken(null);
    await adoptSession(session);
    clearPendingWaits();
    toast.success(`Welcome, @${name}`);
    setStep("done");
    props.onSuccess?.();
  }

  const toSignIn = () => (props.onSignIn ?? props.onCancel)();

  const busyNow = () => sending() || resending() || enrolling();
  const title = () => `Create your ${props.productName} account`;
  const dismiss = () => (props.host === "dialog" ? cancel : undefined);
  const page = () => (props.host === "page" ? props : undefined);

  return (
    <div class="flex flex-col">
      <Show when={page()} fallback={<AuthHeader host="dialog" title={title()} />}>
        {(onPage) => (
          <AuthHeader
            host="page"
            title={title()}
            onCancel={cancel}
            cancelLabel={onPage().cancelLabel}
            cancelDisabled={busyNow()}
          />
        )}
      </Show>
      <Show
        when={webauthnSupported}
        fallback={
          <ViewStep host={props.host} onCancel={dismiss()}>
            <NoPasskeyHelp
              lead={`You need a passkey to create a ${props.productName} account, and this browser can't use one.`}
            />
          </ViewStep>
        }
      >
        <Show when={step() === "details"}>
          <form onSubmit={submitDetails} class="flex flex-col">
            <ViewStep
              host={props.host}
              onCancel={dismiss()}
              cancelDisabled={busyNow()}
              action={
                <Button
                  ref={sendButton}
                  type="submit"
                  {...stepAction(props.host)}
                  busy={sending()}
                  disabled={!sending() && (!detailsValid() || sendWait() > 0)}
                  aria-describedby={agreementId}
                >
                  {sending() ? (
                    "Sending…"
                  ) : sendWait() > 0 ? (
                    <span class={COUNTDOWN_BOX}>
                      <span class={`${COUNTDOWN_CELL} text-center`}>
                        {`Try again in ${sendWait()}s`}
                      </span>
                      <span aria-hidden="true" class={`${COUNTDOWN_CELL} invisible`}>
                        Try again in 00s
                      </span>
                    </span>
                  ) : (
                    "Send verification link"
                  )}
                </Button>
              }
              links={
                props.onSignIn && (
                  <SwitchLine
                    lead="Already have an account?"
                    action="Sign in"
                    onClick={props.onSignIn}
                    disabled={busyNow()}
                  />
                )
              }
            >
              <div class="flex flex-col gap-1.5">
                <div class="flex items-center">
                  <Label for={emailId}>Email</Label>
                  <InfoPopover
                    label="What this address is used for"
                    glyph="i"
                    side="top"
                    body={emailUses()}
                  />
                </div>
                <Input
                  id={emailId}
                  type="email"
                  required
                  autocomplete="email"
                  value={email()}
                  onInput={(e) => setEmail(e.currentTarget.value)}
                  onBlur={() => setEmailLeft(true)}
                  aria-describedby={emailMalformed() ? emailErrorId : undefined}
                  aria-invalid={emailMalformed() ? "true" : undefined}
                />
                <Show when={emailMalformed()}>
                  <Notice tone="danger" size="inline" alert id={emailErrorId}>
                    Please enter a valid email address
                  </Notice>
                </Show>
                <Show when={verificationNonce()} keyed>
                  {(minted) => {
                    onSettled(() => {
                      verificationField?.setAttribute("nonce", minted.nonce);
                    });
                    return (
                      <input
                        ref={verificationField}
                        type="hidden"
                        name="email-verification-token"
                        autocomplete="email-verification-token"
                      />
                    );
                  }}
                </Show>
              </div>

              <Field labelTreatment="plain" label="Handle" hint={HANDLE_HINT}>
                {(field) => (
                  <>
                    <UsernameInput
                      {...field}
                      ref={handleField}
                      required
                      spellcheck="false"
                      value={handle()}
                      onInput={onHandleInput}
                      aria-describedby={describedBy(
                        field["aria-describedby"],
                        handleTaken() && handleTakenId,
                      )}
                      aria-invalid={handleTaken() ? "true" : undefined}
                      status={handleStatus()}
                      invalidMessage={HANDLE_TOO_LONG}
                    />
                    <Show when={handleTaken()}>
                      <Notice tone="danger" size="inline" alert id={handleTakenId}>
                        {CONFLICT_LINE}
                      </Notice>
                    </Show>
                  </>
                )}
              </Field>

              <Field
                labelTreatment="plain"
                label="Date of birth"
                hint={birthdate() ? undefined : "You must be 13 or older to create an account."}
              >
                {(field) => (
                  <>
                    <Input
                      id={field.id}
                      type="date"
                      required
                      autocomplete="bday"
                      min={earliestBirthdate}
                      max={latestBirthdate}
                      value={birthdate()}
                      onInput={(e) => setBirthdate(e.currentTarget.value)}
                      aria-describedby={describedBy(
                        field["aria-describedby"],
                        birthdateLine() !== null && birthdateErrorId,
                      )}
                      aria-invalid={birthdateLine() !== null ? "true" : undefined}
                    />
                    <Show when={birthdateLine()}>
                      {(line) => (
                        <Notice tone="danger" size="inline" alert id={birthdateErrorId}>
                          {line()}
                        </Notice>
                      )}
                    </Show>
                  </>
                )}
              </Field>

              <Field labelTreatment="plain" label="Display name (optional)">
                {(field) => (
                  <Input
                    {...field}
                    type="text"
                    value={displayName()}
                    onInput={(e) => setDisplayName(e.currentTarget.value)}
                  />
                )}
              </Field>

              <TurnstileWidget
                siteKey={props.turnstileSiteKey}
                theme={props.turnstileTheme}
                onToken={setTurnstileToken}
                onReady={(c) => (resetTurnstile = c.reset)}
              />

              <p id={agreementId} class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
                By creating an account you agree to the{" "}
                <a
                  href={props.legal.termsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  class={buttonVariants({ variant: "link", size: "inline" })}
                >
                  Terms of Service
                </a>{" "}
                and acknowledge the{" "}
                <a
                  href={props.legal.privacyHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  class={buttonVariants({ variant: "link", size: "inline" })}
                >
                  Privacy Notice
                </a>
                .
              </p>

              <Show when={detailsError()}>
                {(msg) => (
                  <div ref={detailsErrorLine} tabindex="-1" class="focus:outline-none">
                    <Notice tone="danger" size="inline" alert>
                      {msg()}
                    </Notice>
                  </div>
                )}
              </Show>
            </ViewStep>
          </form>
        </Show>

        <Show when={step() === "verify" ? waiting() : null}>
          {(request) => (
            <ViewStep host={props.host} onCancel={dismiss()} cancelDisabled={busyNow()}>
              <CheckEmailView
                purpose="sign-up"
                productName={props.productName}
                email={request().email}
                pairingCode={pairingCode()}
                status={linkStatus()}
                errorMessage={linkError()}
                onResend={resendLink}
                onChangeEmail={backToDetails}
                onSignIn={props.onSignIn && goToSignIn}
              />
            </ViewStep>
          )}
        </Show>

        <Show when={step() === "passkey"}>
          <ViewStep
            host={props.host}
            onCancel={dismiss()}
            cancelDisabled={busyNow()}
            action={
              <Button {...stepAction(props.host)} onClick={enrollPasskey} busy={enrolling()}>
                {enrolled()
                  ? enrolling()
                    ? "Signing in…"
                    : "Try again"
                  : enrolling()
                    ? "Waiting for your passkey…"
                    : "Add a passkey"}
              </Button>
            }
          >
            <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
              Add a passkey or security key so you can sign back in as{" "}
              <span class="text-ui-ink font-medium wrap-anywhere" translate="no">
                @{registered()}
              </span>
              . This is required to finish creating your account.
            </p>
            <Show when={passkeyError()}>
              {(msg) => (
                <Notice tone="danger" size="inline" alert>
                  {msg()}
                </Notice>
              )}
            </Show>
          </ViewStep>
        </Show>

        <Show when={step() === "ran-out" || step() === "added"}>
          <ViewStep
            host={props.host}
            onCancel={dismiss()}
            action={
              <Button {...stepAction(props.host)} onClick={toSignIn}>
                {step() === "added" ? "Sign in with your new passkey" : "Sign in"}
              </Button>
            }
          >
            <h3
              ref={(heading) => queueMicrotask(() => heading.focus())}
              tabindex="-1"
              class="text-ui-ink text-ui-base font-medium focus:outline-none"
            >
              {step() === "added" ? ADDED_HEADING : RAN_OUT_HEADING}
            </h3>
            <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
              {step() === "added" ? ADDED_LINE : RAN_OUT_LINE}
            </p>
          </ViewStep>
        </Show>

        <Show when={step() === "done"}>
          <ViewStep host={props.host}>
            <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
              You&apos;re all set. Loading {props.productName}…
            </p>
          </ViewStep>
        </Show>
      </Show>
    </div>
  );
}

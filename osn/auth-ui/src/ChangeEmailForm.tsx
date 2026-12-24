import {
  describeAuthError,
  type AccountClient,
  type EmailChangeRequest,
  type StepUpClient,
  type StepUpToken,
} from "@osn/client";
import { Button } from "@shared/ui/ui/button";
import { Field, type FieldControlProps } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, createUniqueId, onCleanup, onSettled, Show } from "solid-js";

import { CheckEmailView, type CheckEmailStatus } from "./CheckEmailView";
import { describedBy, fieldError, type FieldError } from "./error-lines";
import { createLinkPoll, type LinkPollStep } from "./link-poll";
import {
  storedEmailChangeWait,
  writeStoredEmailChangeWait,
  type PendingEmailChangePhase,
} from "./pending-email-change";
import { hasPendingStepUp } from "./pending-step-up";
import { StepUpDialog, type RunPasskeyCeremony } from "./StepUpDialog";

/**
 * Settings-panel surface for changing the account email:
 *   1. Enter the new address → a link is mailed there.
 *   2. Wait (`CheckEmailView`) while the link is confirmed, on any device,
 *      with the number this panel shows.
 *   3. Confirm it's you (`StepUpDialog`, purpose `email_change`: a passkey or
 *      a link to the CURRENT address) → the email swaps and every other
 *      session is revoked.
 *
 * A sensitive action because an email change downstream controls account
 * recovery: a stolen access token alone must not be enough to pivot into
 * permanent takeover.
 *
 * The request, its claim secret, the new address and the step reached, never
 * the pairing number, are kept in the tab's `sessionStorage`, so a reload or a
 * tab the phone discarded comes back to the same step. They go when the change
 * is made, on Start again, when the link expires, when the form leaves the
 * page, and at sign-out.
 */
export interface ChangeEmailFormProps {
  accountClient: AccountClient;
  stepUpClient: StepUpClient;
  /** Fires after a successful email swap with the new address. */
  onChanged?: (newEmail: string) => void;
  /** Forwarded to the step-up dialog so passkeys work when available. */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /** The active profile. The wait is stored under it and resumes only for it. */
  profileId?: string;
}

type Phase = "enter_email" | "check_email" | "confirmed" | "step_up" | "finishing" | "done";

const RESEND_WAIT_SECONDS = 120;

const LIMIT_LINE =
  "We've sent all the links we can for this request. Use the newest one, or start again.";
const RESEND_FAILED_LINE = "We couldn't send a new link just now. Try again in a moment.";

export function ChangeEmailForm(props: ChangeEmailFormProps) {
  const resumed = storedEmailChangeWait(props.profileId);
  const initialPhase = (): Phase => {
    if (!resumed) return "enter_email";
    if (resumed.phase === "step_up") {
      return hasPendingStepUp("email_change", props.profileId) ? "step_up" : "confirmed";
    }
    return resumed.phase;
  };
  const [phase, setPhase] = createSignal<Phase>(initialPhase());
  const [newEmail, setNewEmail] = createSignal(resumed?.email ?? "");
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<FieldError | null>(null);
  const errorId = createUniqueId();
  const [request, setRequest] = createSignal<EmailChangeRequest | null>(
    resumed ? { ...resumed, pairingCode: "" } : null,
  );
  const [pairingCode, setPairingCode] = createSignal<string | undefined>(undefined);
  const [linkStatus, setLinkStatus] = createSignal<CheckEmailStatus>("waiting");
  const [linkError, setLinkError] = createSignal<string | undefined>(undefined);
  const linkPoll = createLinkPoll(pollLink);
  let refocusEmail = false;
  let disposed = false;
  onCleanup(() => {
    disposed = true;
    writeStoredEmailChangeWait(null);
  });

  function persist(req: EmailChangeRequest, nextPhase: PendingEmailChangePhase) {
    if (disposed) return;
    const base = {
      requestId: req.requestId,
      claimSecret: req.claimSecret,
      email: newEmail(),
      expiresAt: req.expiresAt,
      phase: nextPhase,
    };
    writeStoredEmailChangeWait(
      props.profileId === undefined ? base : { ...base, profileId: props.profileId },
    );
  }

  onSettled(() => {
    if (resumed?.phase === "check_email") linkPoll.now();
  });

  async function sendLink() {
    const begun = await props.accountClient.changeEmailBegin({ newEmail: newEmail() });
    setRequest(begun);
    setPairingCode(begun.pairingCode);
    setLinkError(undefined);
    setLinkStatus("waiting");
    persist(begun, "check_email");
    linkPoll.start();
  }

  async function begin() {
    if (busy()) return;
    setBusy(true);
    setError(null);
    try {
      await sendLink();
      setPhase("check_email");
    } catch (e) {
      setError(fieldError(describeAuthError(e, "details"), e));
    } finally {
      setBusy(false);
    }
  }

  async function pollLink(): Promise<LinkPollStep> {
    const current = request();
    if (!current || phase() !== "check_email") return "stop";
    const answer = await props.accountClient.changeEmailStatus({
      requestId: current.requestId,
      claimSecret: current.claimSecret,
    });
    if (request() !== current || phase() !== "check_email") return "stop";
    if (answer.status === "pending") {
      if (answer.pairingCode !== undefined) setPairingCode(answer.pairingCode);
      return "wait";
    }
    if (answer.status === "confirmed") {
      setError(null);
      persist(current, "step_up");
      setPhase("step_up");
      return "stop";
    }
    writeStoredEmailChangeWait(null);
    setLinkStatus("expired");
    return "stop";
  }

  async function resendLink() {
    const current = request();
    if (!current || phase() !== "check_email") return;
    if (linkStatus() === "expired") {
      try {
        await sendLink();
      } catch (err) {
        if (phase() !== "check_email") return;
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
      answer = await props.accountClient.changeEmailResend({
        requestId: current.requestId,
        claimSecret: current.claimSecret,
      });
    } catch (err) {
      if (request() !== current || phase() !== "check_email") return;
      setLinkError(RESEND_FAILED_LINE);
      setLinkStatus("error");
      throw err;
    }
    if (request() !== current || phase() !== "check_email") return;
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
    writeStoredEmailChangeWait(null);
    setLinkStatus("expired");
    throw new Error("The link expired");
  }

  function cancelStepUp() {
    const current = request();
    if (current) persist(current, "confirmed");
    setPhase("confirmed");
  }

  function retryStepUp() {
    const current = request();
    if (current) persist(current, "step_up");
    setError(null);
    setPhase("step_up");
  }

  function changeAddress() {
    linkPoll.stop();
    writeStoredEmailChangeWait(null);
    setRequest(null);
    setPairingCode(undefined);
    setError(null);
    refocusEmail = true;
    setPhase("enter_email");
  }

  async function complete(stepUp: StepUpToken) {
    const current = request();
    if (!current) return;
    setPhase("finishing");
    setBusy(true);
    try {
      const result = await props.accountClient.changeEmailComplete({
        requestId: current.requestId,
        claimSecret: current.claimSecret,
        stepUpToken: stepUp.token,
      });
      writeStoredEmailChangeWait(null);
      setRequest(null);
      setPairingCode(undefined);
      setNewEmail(result.email);
      setPhase("done");
      props.onChanged?.(result.email);
    } catch (e) {
      persist(current, "confirmed");
      setError(fieldError(describeAuthError(e), e));
      setPhase("confirmed");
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
  const takeFocus = (line: HTMLElement) => queueMicrotask(() => line.focus());
  const tie = (field: FieldControlProps) => ({
    id: field.id,
    "aria-describedby": describedBy(field["aria-describedby"], error() && errorId),
    "aria-invalid": error()?.invalid ? ("true" as const) : undefined,
  });

  return (
    <div class="flex flex-col gap-3">
      <h2 class="text-ui-ink text-ui-md font-ui-title">Change email</h2>

      <Show when={phase() === "enter_email"}>
        <Field labelTreatment="plain" label="New email">
          {(field) => (
            <>
              <Input
                ref={(el) => {
                  if (refocusEmail) {
                    refocusEmail = false;
                    queueMicrotask(() => el.focus());
                  }
                }}
                type="email"
                autocomplete="email"
                autocapitalize="none"
                spellcheck="false"
                value={newEmail()}
                onInput={(e) => setNewEmail(e.currentTarget.value)}
                {...tie(field)}
              />
              {errorLine()}
            </>
          )}
        </Field>
        <Button class="max-md:h-10" onClick={begin} busy={busy()} disabled={!busy() && !newEmail()}>
          {busy() ? "Sending…" : "Send a link"}
        </Button>
      </Show>

      <Show when={phase() === "check_email"}>
        <CheckEmailView
          purpose="email-change"
          email={newEmail()}
          status={linkStatus()}
          errorMessage={linkError()}
          pairingCode={pairingCode()}
          resendWaitSeconds={RESEND_WAIT_SECONDS}
          onResend={resendLink}
          onChangeEmail={changeAddress}
        />
      </Show>

      <Show when={phase() === "confirmed"}>
        <p
          ref={takeFocus}
          tabindex="-1"
          class="text-ui-sm leading-ui-snug text-ui-ink-secondary focus:outline-none"
        >
          We&apos;ve confirmed{" "}
          <strong class="text-ui-ink font-medium wrap-anywhere" translate="no">
            {newEmail()}
          </strong>
          . Confirm it&apos;s you to finish changing your email.
        </p>
        {errorLine()}
        <div class="flex flex-col gap-2">
          <Button class="max-md:h-10" onClick={retryStepUp}>
            {error() ? "Try again" : "Confirm it's you"}
          </Button>
          <Button variant="outline" class="max-md:h-10" onClick={changeAddress}>
            Start again
          </Button>
        </div>
      </Show>

      <Show when={phase() === "step_up"}>
        <StepUpDialog
          client={props.stepUpClient}
          runPasskeyCeremony={props.runPasskeyCeremony}
          purpose="email_change"
          profileId={props.profileId}
          reason="To change your email, confirm it's you."
          onToken={(tok) => void complete(tok)}
          onCancel={cancelStepUp}
        />
      </Show>

      <Show when={phase() === "finishing"}>
        <p
          ref={takeFocus}
          tabindex="-1"
          class="text-ui-sm leading-ui-snug text-ui-ink-secondary focus:outline-none"
        >
          Changing your email…
        </p>
      </Show>

      <Show when={phase() === "done"}>
        <p
          ref={takeFocus}
          tabindex="-1"
          class="text-ui-sm leading-ui-snug text-ui-ink-secondary focus:outline-none"
        >
          Your email is now{" "}
          <strong class="text-ui-ink font-medium wrap-anywhere" translate="no">
            {newEmail()}
          </strong>
          .
        </p>
      </Show>
    </div>
  );
}

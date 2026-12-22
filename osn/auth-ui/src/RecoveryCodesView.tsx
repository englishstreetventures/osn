import {
  describeAuthError,
  type RecoveryClient,
  type RecoveryCodesStatus,
  type StepUpClient,
  type StepUpToken,
  type TotpClient,
} from "@osn/client";
import { Button } from "@shared/ui/ui/button";
import { Card } from "@shared/ui/ui/card";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { createEffect, createSignal, createUniqueId, flush, For, onCleanup, Show } from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { createCopy } from "./clipboard";
import { LoadFailed } from "./LoadFailed";
import { hasPendingStepUp } from "./pending-step-up";
import { ownRead, writeEnd, type SettingsRead, type WriteEnd } from "./settings-read";
import { StepUpDialog, type RunPasskeyCeremony } from "./StepUpDialog";
import { stepAction, ViewStep } from "./ViewParts";

/**
 * What the view hands its host while new codes are on their way (Generate's
 * request out) or on screen and not yet saved.
 */
export interface UnsavedCodes {
  /**
   * Asks "Leave without saving your codes?" in the view's own sheet. Resolves
   * `true` once the person chooses Leave and the sheet has left, and `false`
   * on Cancel, Escape, a press outside or a drag down. With the codes on
   * their way, it waits for them first, and resolves `true` without asking
   * when none come. Asked again while it waits, while the question is open or
   * while the sheet leaves, it resolves `false` at once, so a second
   * navigation is refused rather than run after the first. The view going
   * while it asks answers `false`.
   */
  readonly askToLeave: () => Promise<boolean>;
}

const LOW_CODES = 3;
const COPY_FAILED = "Couldn't copy the codes. Copy them by hand or download the .txt.";

/**
 * Settings-panel surface for generating and displaying recovery codes
 * (Copenhagen Book M2). The codes are returned by the server exactly once;
 * this component surfaces a copy-to-clipboard and a .txt download so users
 * can reliably save them before dismissing.
 *
 * Design notes
 * ------------
 * - The component never persists the codes anywhere in the client — no
 *   localStorage, no application state beyond the signal that drives this
 *   view. Once the user dismisses, the codes are gone on the client side.
 *   The server keeps only hashes.
 * - Generation is step-up gated (M-PK1): a stolen access token alone must not
 *   be able to burn the account's existing codes. The ceremony runs through
 *   `StepUpDialog`, exactly as in `PasskeysView`, and the token it mints is
 *   passed straight to the generate call.
 * - The status line (`GET /recovery/status`) is what tells a user they have
 *   no codes at all. It carries counts only, never a code, so it needs no
 *   step-up — and gating it would be circular, since the answer is what tells
 *   the user whether starting a ceremony is worth it. A failed status read
 *   never blocks generation: it says so in the count's place, with a Try
 *   again, and leaves the count unknown.
 * - Regenerating invalidates any previous set server-side, so it asks for
 *   confirmation first — the easy footgun is rotating the set while the
 *   previous codes are still taped to a fridge somewhere.
 * - The count may be one the host remembered, being read again behind it
 *   (`read`). Generate is busy from the press until that read lands, and
 *   chooses between the warning and the step-up from what it says. A new set
 *   forgets the old count at once, so it is never shown again; the count is
 *   read again behind the codes on screen.
 * - New codes on screen and not yet saved are the only copy anywhere, and the
 *   set they replaced is already revoked; the same holds while Generate's
 *   request is out. The view guards a reload or a closed tab itself
 *   (`beforeunload`). An in-app move is the host's to see,
 *   since only the host has the router: the view hands it the question to ask
 *   (`onUnsavedChange`), and asks it in its own sheet.
 */
export interface RecoveryCodesViewProps {
  /** Recovery client, built via `createRecoveryClient({ issuerUrl, authFetch })`. */
  client: RecoveryClient;
  /** Step-up client, built via `createStepUpClient({ issuerUrl, authFetch })`. */
  stepUpClient: StepUpClient;
  /**
   * Executes the browser-side WebAuthn assertion for the step-up ceremony.
   * Kept caller-side so the host picks the WebAuthn wrapper.
   */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /**
   * TOTP client. Supplied, the step-up dialog offers the authenticator-app
   * factor wherever the ceremony and the account allow it. Omitted, it does
   * not. See `StepUpDialog.totpClient`.
   */
  totpClient?: TotpClient;
  /**
   * The active profile, which the step-up sheet keeps an emailed link's wait
   * under: a reload comes back to that wait only on the same profile.
   */
  profileId?: string;
  /**
   * The host cannot deliver mail: the step-up sheet offers no emailed link.
   * See `StepUpDialog.passkeyOnly`. No host passes it today.
   */
  passkeyOnly?: boolean;
  /** Fires once the user has acknowledged saving the codes. */
  onSaved?: () => void;
  /**
   * Told when new codes are on their way (Generate's request out) or on
   * screen unsaved, with the question to ask before leaving them, and `null`
   * once they are saved, ticked as saved, none came, or the view goes. Not called as the view mounts. A host runs `askToLeave` before any
   * in-app navigation that would unmount the view, and goes on only on `true`
   * (Musubi: the router's `useBeforeLeave`). Without it, only a reload or a
   * closed tab asks first.
   */
  onUnsavedChange?: (unsaved: UnsavedCodes | null) => void;
  /** Product name the downloaded file is named after — e.g. "Musubi". */
  productName: string;
  /**
   * The status, read by the host (Musubi's page cache), which may draw it
   * from memory and read it again behind it. Read once, when the view mounts.
   * Omitted, the view reads `client.getRecoveryCodesStatus()` itself.
   */
  read?: SettingsRead<RecoveryCodesStatus>;
}

/**
 * The name the codes download under, led by the product so a user who keeps
 * codes for several services can tell the files apart: "Musubi" →
 * `musubi-recovery-codes.txt`. Accents fold to their plain letter; anything
 * else that is not an ASCII letter or digit becomes a hyphen, and a name left
 * with nothing falls back to the bare filename.
 */
export function recoveryCodesFileName(productName: string): string {
  const slug = productName
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug ? `${slug}-recovery-codes.txt` : "recovery-codes.txt";
}

function formatDate(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function RecoveryCodesView(props: RecoveryCodesViewProps) {
  const [codes, setCodes] = createSignal<string[] | null>(null);
  const [busy, setBusy] = createSignal(false);
  const [error, setError] = createSignal<string | null>(null);
  const [acknowledged, setAcknowledged] = createSignal(false);
  const [pending, setPending] = createSignal(
    !props.passkeyOnly && hasPendingStepUp("recovery_generate", props.profileId),
  );
  const [confirmRotate, setConfirmRotate] = createSignal(false);
  const [checking, setChecking] = createSignal(false);
  const clip = createCopy(COPY_FAILED);
  const [asking, setAsking] = createSignal(false);
  const rotateLineId = createUniqueId();
  const leaveLineId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;
  let generate: HTMLButtonElement | undefined;

  const unsaved = () => busy() || (codes() !== null && !acknowledged());
  let generating: Promise<void> | null = null;
  let disposed = false;

  function handleBeforeUnload(e: BeforeUnloadEvent) {
    if (!unsaved()) return;
    e.preventDefault();
    e.returnValue = "";
  }

  let questionOut = false;
  let settleAsk: ((leave: boolean) => void) | null = null;
  let leaving: (() => void) | null = null;
  async function askToLeave(): Promise<boolean> {
    if (!unsaved()) return true;
    if (questionOut) return false;
    questionOut = true;
    try {
      if (generating) await generating;
      if (disposed) return false;
      if (!unsaved()) return true;
      return await new Promise<boolean>((resolve) => {
        settleAsk = resolve;
        setAsking(true);
      });
    } finally {
      questionOut = false;
    }
  }
  function answer(leave: boolean) {
    const settle = settleAsk;
    if (!settle) return;
    settleAsk = null;
    setAsking(false);
    if (!leave) {
      settle(false);
      return;
    }
    leaving = () => {
      leaving = null;
      settle(true);
    };
  }
  const unsavedCodes: UnsavedCodes = { askToLeave };

  let reported = false;
  createEffect(
    unsaved,
    (now) => {
      if (now === reported) return;
      reported = now;
      props.onUnsavedChange?.(now ? unsavedCodes : null);
    },
    { defer: true },
  );

  createEffect(unsaved, (now) => {
    if (typeof window === "undefined") return;
    if (now) window.addEventListener("beforeunload", handleBeforeUnload);
    else window.removeEventListener("beforeunload", handleBeforeUnload);
  });

  onCleanup(() => {
    disposed = true;
    const settle = settleAsk;
    settleAsk = null;
    settle?.(false);
    leaving?.();
    const tell = props.onUnsavedChange;
    if (reported && tell) queueMicrotask(() => tell(null));
    if (typeof window === "undefined") return;
    window.removeEventListener("beforeunload", handleBeforeUnload);
  });

  const status = props.read ?? ownRead(() => props.client.getRecoveryCodesStatus());

  const count = () => status.value() ?? null;
  const readFailure = status.failure;
  const hasCodes = () => {
    const s = count();
    return s != null && s.total > 0;
  };
  const noCodes = () => count()?.total === 0;

  const mayHaveCodes = () => {
    const s = count();
    return s == null || s.total > 0;
  };

  const firstLoad = () => status.state() === "pending";

  const locked = () => busy() || pending() || checking() || firstLoad();

  async function requestGenerate() {
    if (locked()) return;
    setError(null);
    setChecking(true);
    try {
      await status.settled();
    } finally {
      setChecking(false);
      flush();
    }
    if (locked()) return;
    if (mayHaveCodes()) {
      setConfirmRotate(true);
      return;
    }
    setPending(true);
  }

  function confirmRotation() {
    setConfirmRotate(false);
    setPending(true);
  }

  async function handleStepUp(token: StepUpToken) {
    setPending(false);
    setBusy(true);
    setError(null);
    const finish: (end: WriteEnd<RecoveryCodesStatus>) => void = status.write();
    let landed!: () => void;
    generating = new Promise<void>((resolve) => (landed = resolve));
    try {
      const res = await props.client.generateRecoveryCodes({
        stepUpToken: token.token,
      });
      clip.reset();
      setCodes(res.codes);
      setAcknowledged(false);
      finish("unknown");
      heading?.focus();
    } catch (e) {
      finish(writeEnd(e));
      setError(describeAuthError(e));
    } finally {
      setBusy(false);
      generating = null;
      landed();
    }
  }

  function cancelStepUp() {
    setPending(false);
    flush();
    const active = document.activeElement;
    if (active === null || active === document.body) generate?.focus();
  }

  function copyToClipboard() {
    const c = codes();
    if (!c) return;
    void clip.copy(c.join("\n"), () => codes() === c);
  }

  function downloadTxt() {
    const c = codes();
    if (!c) return;
    const blob = new Blob([c.join("\n") + "\n"], { type: "text/plain" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = recoveryCodesFileName(props.productName);
    a.click();
    URL.revokeObjectURL(url);
  }

  function acknowledge() {
    setAcknowledged(true);
    setCodes(null);
    clip.reset();
    props.onSaved?.();
    heading?.focus();
  }

  return (
    <div class="flex flex-col gap-3">
      <h2
        ref={heading}
        tabindex="-1"
        class="text-ui-ink text-ui-md font-ui-title focus:outline-none"
      >
        Recovery codes
      </h2>
      <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
        A recovery code gets you back in without your passkey, your email or another device. Each
        code works once, and a new set replaces the old one.
      </p>
      <Show
        when={codes() !== null}
        fallback={
          <>
            <div aria-busy={firstLoad() ? "true" : undefined} class="flex flex-col gap-3">
              <Show
                when={!firstLoad()}
                fallback={<Skeleton standsFor="line" width={56} height={5} />}
              >
                <Show when={readFailure()}>
                  {(failure) => (
                    <LoadFailed
                      lead="Your recovery codes didn't load."
                      error={failure().error}
                      onRetry={status.retry}
                    />
                  )}
                </Show>
                <Show when={count()}>
                  {(s) => (
                    <Show
                      when={s().total > 0}
                      fallback={
                        <Notice tone="warn" size="sm">
                          You don&apos;t have any recovery codes yet.
                        </Notice>
                      }
                    >
                      <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
                        {s().active} of {s().total} codes unused
                        <Show when={s().generatedAt}>
                          {(ts) => <> · created {formatDate(ts())}</>}
                        </Show>
                      </p>
                      <Show when={s().active <= LOW_CODES}>
                        <Notice tone="warn" size="sm">
                          {s().active === 0
                            ? "You've used every recovery code. Generate a new set to keep this way back in."
                            : "You're running low on recovery codes. Generate a new set before they run out."}
                        </Notice>
                      </Show>
                    </Show>
                  )}
                </Show>
              </Show>
            </div>
            <Show when={error()}>
              {(msg) => (
                <Notice tone="danger" size="inline" alert>
                  {msg()}
                </Notice>
              )}
            </Show>
            <Button
              ref={generate}
              variant={noCodes() ? "default" : "secondary"}
              class="self-start max-md:h-10"
              onClick={requestGenerate}
              busy={busy() || checking()}
              disabled={!busy() && !checking() && (pending() || firstLoad())}
            >
              {busy()
                ? "Generating…"
                : checking() || firstLoad()
                  ? "Checking…"
                  : hasCodes()
                    ? "Generate new codes"
                    : "Generate recovery codes"}
            </Button>
          </>
        }
      >
        <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
          Save these codes somewhere safe. You will not see them again.
        </p>
        <Card variant="muted" radius="md" padding="sm">
          <ul
            translate="no"
            class="font-ui-mono text-ui-sm leading-ui-tight text-ui-ink grid grid-cols-1 gap-3"
          >
            <For each={codes()!}>{(c) => <li class="text-balance wrap-break-word">{c}</li>}</For>
          </ul>
        </Card>
        <Show when={clip.failure()}>
          {(msg) => (
            <Notice tone="danger" size="inline" alert>
              {msg()}
            </Notice>
          )}
        </Show>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" class="max-md:h-10" onClick={copyToClipboard}>
            <CopyGlyph tone="tertiary" />
            Copy
          </Button>
          <Button variant="outline" class="max-md:h-10" onClick={downloadTxt}>
            Download .txt
          </Button>
        </div>
        <output
          aria-live="polite"
          aria-atomic="true"
          class="text-ui-sm leading-ui-snug text-ui-ink-secondary block min-h-lh"
        >
          {clip.said()}
        </output>
        <Checkbox
          size="sm"
          touch
          checked={acknowledged()}
          onChange={setAcknowledged}
          label="I've saved these codes somewhere safe."
        />
        <Button class="self-start max-md:h-10" onClick={acknowledge} disabled={!acknowledged()}>
          Done
        </Button>
      </Show>
      <Dialog open={confirmRotate()} onOpenChange={setConfirmRotate}>
        <DialogContent presentation="sheet" class="md:max-w-sm">
          <AuthHeader host="dialog" title="Generate a new set?" />
          <ViewStep
            host="dialog"
            onCancel={() => setConfirmRotate(false)}
            cancelDescribedBy={rotateLineId}
            action={
              <Button {...stepAction("dialog")} onClick={confirmRotation}>
                Generate new set
              </Button>
            }
          >
            <div id={rotateLineId} class="flex flex-col gap-2">
              <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
                Your existing recovery codes stop working immediately — any copy you've saved
                elsewhere becomes useless.
              </p>
              <p class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
                You'll be asked to confirm it's you before the new codes are generated.
              </p>
            </div>
          </ViewStep>
        </DialogContent>
      </Dialog>
      <Dialog
        open={asking()}
        onOpenChange={(open) => {
          if (!open) answer(false);
        }}
        onOpenChangeComplete={(open) => {
          if (!open) queueMicrotask(() => leaving?.());
        }}
      >
        <DialogContent presentation="sheet" class="md:max-w-sm">
          <AuthHeader host="dialog" title="Leave without saving your codes?" />
          <ViewStep
            host="dialog"
            onCancel={() => answer(false)}
            cancelDescribedBy={leaveLineId}
            action={
              <Button {...stepAction("dialog")} onClick={() => answer(true)}>
                Leave
              </Button>
            }
          >
            <p id={leaveLineId} class="text-ui-sm leading-ui-snug text-ui-ink-secondary">
              You won't see these codes again, and any codes you had before have stopped working. To
              have codes you can use, you'd need to generate a new set.
            </p>
          </ViewStep>
        </DialogContent>
      </Dialog>
      <Show when={pending()}>
        <StepUpDialog
          client={props.stepUpClient}
          onToken={handleStepUp}
          onCancel={cancelStepUp}
          runPasskeyCeremony={props.runPasskeyCeremony}
          passkeyOnly={props.passkeyOnly}
          profileId={props.profileId}
          totpClient={props.totpClient}
          reason="To generate recovery codes, confirm it's you."
          purpose="recovery_generate"
        />
      </Show>
    </div>
  );
}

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
import { Dialog, DialogContent } from "@shared/ui/ui/dialog";
import { Notice } from "@shared/ui/ui/notice";
import { Skeleton } from "@shared/ui/ui/skeleton";
import { createEffect, createSignal, createUniqueId, For, on, onCleanup, Show } from "solid-js";

import { AuthHeader } from "./AuthHeader";
import { LoadFailed } from "./LoadFailed";
import { ownRead, writeEnd, type SettingsRead, type WriteEnd } from "./settings-read";
import { exitWaitMs, OnUnmount } from "./sheet-exit";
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

/** The fewest codes left before the panel warns that they are running out. */
const LOW_CODES = 3;
/** How long "Copied" stays in the copy row's live region. */
const COPIED_MS = 2000;
const COPIED = "Copied";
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
  const [pending, setPending] = createSignal(false);
  const [confirmRotate, setConfirmRotate] = createSignal(false);
  // Generate pressed while the count is read again: busy until it lands.
  const [checking, setChecking] = createSignal(false);
  // The codes step's own line, so a refused copy never shows above Generate.
  const [copyError, setCopyError] = createSignal<string | null>(null);
  // The copy row's live region: empty until a write lands.
  const [copied, setCopied] = createSignal("");
  const [asking, setAsking] = createSignal(false);
  const rotateLineId = createUniqueId();
  const leaveLineId = createUniqueId();
  let heading: HTMLHeadingElement | undefined;

  // The freshly-shown codes are the ONLY copy the client ever holds, and the
  // previous set is already revoked server-side by the time they render — so
  // leaving before the user saves loses the codes silently. That holds from
  // the moment Generate's request leaves: the server may mint the set and
  // revoke the old one whether or not the page is still here to show it.
  // Ticking "I've saved these" is the person saying they are safe.
  const unsaved = () => busy() || (codes() !== null && !acknowledged());
  // Generate's request, while it is out: a question waits for its codes.
  let generating: Promise<void> | null = null;
  let disposed = false;

  function handleBeforeUnload(e: BeforeUnloadEvent) {
    if (!unsaved()) return;
    e.preventDefault();
    // Legacy browsers gate the native prompt on a set `returnValue`.
    e.returnValue = "";
  }

  // One question at a time, from the ask until its answer is handed over: a
  // second ask meanwhile is refused, so the host never runs two navigations
  // off one Leave.
  let questionOut = false;
  let settleAsk: ((leave: boolean) => void) | null = null;
  // Leave chosen, and the sheet on its way out: the answer waits for its exit
  // to end, as `StepUpDialog` hands over its token (`sheet-exit.ts`), so the
  // move it lets run never cuts the slide short.
  let leaving: (() => void) | null = null;
  let leaveFallback: ReturnType<typeof setTimeout> | undefined;
  let leavePanel: HTMLDivElement | undefined;
  async function askToLeave(): Promise<boolean> {
    if (!unsaved()) return true;
    if (questionOut) return false;
    questionOut = true;
    try {
      // Codes on their way: ask about them once they are here, or not at all
      // if none come.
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
      clearTimeout(leaveFallback);
      settle(true);
    };
    leaveFallback = setTimeout(() => leaving?.(), exitWaitMs(leavePanel));
  }
  const unsavedCodes: UnsavedCodes = { askToLeave };

  // Reported on a change only, never as the view mounts, and cleared on the
  // way out only when this view's own report stands: a view going never wipes
  // what another told the host.
  let reported = false;
  createEffect(
    on(
      unsaved,
      (now) => {
        if (now === reported) return;
        reported = now;
        props.onUnsavedChange?.(now ? unsavedCodes : null);
      },
      { defer: true },
    ),
  );

  // Listened for only while codes are unsaved: a page holding a
  // `beforeunload` listener can be kept out of the back/forward cache.
  createEffect(
    on(unsaved, (now) => {
      if (typeof window === "undefined") return;
      if (now) window.addEventListener("beforeunload", handleBeforeUnload);
      else window.removeEventListener("beforeunload", handleBeforeUnload);
    }),
  );

  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    disposed = true;
    clearTimeout(copiedTimer);
    answer(false);
    // Leave was chosen: the move it lets run goes ahead.
    leaving?.();
    if (reported) props.onUnsavedChange?.(null);
    if (typeof window === "undefined") return;
    window.removeEventListener("beforeunload", handleBeforeUnload);
  });

  // Fails soft: a status read that errors leaves the count unknown rather than
  // stranding the user on an error screen with no way to make codes. The
  // failure is never a count: it shows in the count's place, with Try again.
  const status = props.read ?? ownRead(() => props.client.getRecoveryCodesStatus());

  const count = () => status.value() ?? null;
  const readFailure = status.failure;
  const hasCodes = () => {
    const s = count();
    return s != null && s.total > 0;
  };
  // Known to hold none: the one state where generating is the panel's ask.
  const noCodes = () => count()?.total === 0;

  // An unreadable status counts as "might have codes". Rotation is
  // destructive, so a failed count must not silently skip the warning.
  const mayHaveCodes = () => {
    const s = count();
    return s == null || s.total > 0;
  };

  // The skeleton and the disabled "Checking…" stand for a count not yet
  // known: before the first read lands, and after a new set until it is read
  // again — the old set's count is never shown once it is gone. A read behind
  // a count already shown leaves it on screen.
  const firstLoad = () => status.state() === "pending";

  // Freezes the generate button while a ceremony is in flight, so a double
  // click can't queue a second rotation behind the first — and while the
  // count is unknown, since then the panel can't tell a first set from a
  // rotation and would warn a brand-new user about codes they don't have.
  const locked = () => busy() || pending() || checking() || firstLoad();

  async function requestGenerate() {
    if (locked()) return;
    setError(null);
    // The count on screen may be one remembered and being read again: wait
    // for that read, busy from the press, and decide from what it says.
    setChecking(true);
    try {
      await status.settled();
    } finally {
      setChecking(false);
    }
    if (locked()) return;
    // Rotation is destructive — the existing set is revoked the moment the new
    // one is minted. Gate it behind an explicit confirmation dialog. A brand-new
    // account (no codes to lose) skips straight to the ceremony.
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
      setCopyError(null);
      setCodes(res.codes);
      setAcknowledged(false);
      // The old set's count goes now, and the new one is read behind the
      // codes on screen. The codes themselves never reach the read.
      finish("unknown");
      // Generate, which held focus, went with the panel it sat in.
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
  }

  let lastCopied = "";
  async function copyToClipboard() {
    const c = codes();
    if (!c) return;
    setCopyError(null);
    clearTimeout(copiedTimer);
    setCopied("");
    try {
      // A browser with no clipboard API throws here too, into the same line.
      await navigator.clipboard.writeText(c.join("\n"));
    } catch {
      setCopyError(COPY_FAILED);
      return;
    }
    if (codes() !== c) return;
    // VoiceOver skips a message the same as the last it read, even with the
    // region emptied between: a no-break space makes each one new.
    const message = lastCopied === COPIED ? `${COPIED}\u00a0` : COPIED;
    lastCopied = message;
    setCopied(message);
    copiedTimer = setTimeout(() => setCopied(""), COPIED_MS);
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
    setCopyError(null);
    clearTimeout(copiedTimer);
    setCopied("");
    props.onSaved?.();
    // Done went with the codes.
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
            {/* The first `GET /recovery/status` read gates the button (it is
                what tells a rotation from a first set), so on a slow link the
                panel would otherwise show a blank gap above a disabled
                button — indistinguishable from a broken one. Reserve the
                line's height so nothing shifts when the count lands. */}
            <div aria-busy={firstLoad() || undefined} class="flex flex-col gap-3">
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
                {/* The count, kept on screen while it is read again behind it. */}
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
            {/* At its own width. Filled only when the count says there are no
                codes, the one state where generating is what the panel asks
                for; otherwise a set may exist and this replaces it.
                Busy only for a wait this button started — its generate, or
                the read again it waits on; a count not yet known and an open
                step-up hold it disabled. */}
            <Button
              variant={noCodes() ? "default" : "secondary"}
              class="self-start max-md:h-10"
              onClick={requestGenerate}
              busy={busy() || checking()}
              disabled={!busy() && !checking() && (pending() || firstLoad())}
            >
              {busy()
                ? "Generating…"
                : // Same reason as the skeleton: say why the button is
                  // disabled instead of leaving it looking dead.
                  checking() || firstLoad()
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
        {/* The codes are already the person's, held here to copy: a well. One
            column on a phone, so no code breaks across lines; the list is not
            for translating. */}
        <Card variant="muted" radius="md" padding="sm">
          <ul
            translate="no"
            class="font-ui-mono text-ui-sm text-ui-ink grid grid-cols-1 gap-2 md:grid-cols-2"
          >
            <For each={codes()!}>{(c) => <li class="whitespace-nowrap">{c}</li>}</For>
          </ul>
        </Card>
        <Show when={copyError()}>
          {(msg) => (
            <Notice tone="danger" size="inline" alert>
              {msg()}
            </Notice>
          )}
        </Show>
        <div class="flex flex-wrap gap-2">
          <Button variant="outline" class="max-md:h-10" onClick={copyToClipboard}>
            Copy
          </Button>
          <Button variant="outline" class="max-md:h-10" onClick={downloadTxt}>
            Download .txt
          </Button>
        </div>
        {/* "Copied" is said under the buttons, outside them (a button's
            content is not reliably read out), by a region drawn before any
            copy so the words arriving are announced. Its line is held empty,
            so nothing under it moves as the word comes and goes. */}
        <output
          aria-live="polite"
          aria-atomic="true"
          class="text-ui-sm leading-ui-snug text-ui-ink-secondary block min-h-lh"
        >
          {copied()}
        </output>
        <Checkbox
          size="sm"
          touch
          checked={acknowledged()}
          onChange={setAcknowledged}
          label="I've saved these codes somewhere safe."
        />
        {/* At its own width, as every action in the Security panels. */}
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
      {/* Asked by the host before it leaves codes unsaved (`askToLeave`).
          Cancel, Escape, a press outside and a drag down all stay; Leave
          answers once the sheet has left. */}
      <Dialog
        open={asking()}
        onOpenChange={(open) => {
          if (!open) answer(false);
        }}
      >
        <DialogContent ref={(el) => (leavePanel = el)} presentation="sheet" class="md:max-w-sm">
          <OnUnmount onGone={() => queueMicrotask(() => leaving?.())} />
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
          totpClient={props.totpClient}
          reason="To generate recovery codes, confirm it's you."
          purpose="recovery_generate"
        />
      </Show>
    </div>
  );
}

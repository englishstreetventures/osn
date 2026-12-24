import {
  describeAuthError,
  type PasskeysClient,
  type PasskeySummary,
  type StepUpClient,
  type StepUpToken,
  type TotpClient,
} from "@osn/client";
import { toast } from "@shared/toast";
import { Button } from "@shared/ui/ui/button";
import { Input } from "@shared/ui/ui/input";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, createUniqueId, flush, For, onCleanup, Show } from "solid-js";

import { lastUsedLine } from "./dates";
import { fieldError, plainError, type FieldError } from "./error-lines";
import { LoadFailed } from "./LoadFailed";
import { describePasskeyError } from "./passkey-errors";
import { hasPendingStepUp } from "./pending-step-up";
import { RowPlaceholder } from "./RowPlaceholder";
import { ownRead, writeEnd, type SettingsRead, type WriteEnd } from "./settings-read";
import { SettingsRow } from "./SettingsRow";
import {
  StepUpDialog,
  type RunPasskeyCeremony,
  type RunPasskeyRegistration,
  type StepUpCause,
} from "./StepUpDialog";
import { dayDate } from "./time-labels";

/**
 * Settings-panel surface for listing, renaming, and deleting the caller's
 * passkeys. Mirrors `SessionsView` in shape.
 *
 * Design notes
 * ------------
 * - The list response intentionally omits `credentialId` — the
 *   only handle the UI needs is the opaque `pk_<hex>` `id`.
 * - Both rename and delete are step-up gated. Rename is gated
 *   because relabelling is a precondition-inflation attack on the very
 *   confirmation prompt the user uses to choose which credential to
 *   delete.
 * - Once a step-up is in flight, every Rename / Remove button on the
 *   page is disabled so a rapid double-click can't mutate a
 *   different credential than the one the user just confirmed.
 * - A removal asks nothing of its own: the step-up sheet opens titled with
 *   the passkey's name, its warning says what removing it costs, and the
 *   factor picked there commits it.
 * - The list may be one the host remembered, being read again behind it
 *   (`read`). Remove and Save are busy from the press until that read lands,
 *   then act only on a passkey still in it, under its name as it now reads.
 * - The last passkey cannot be removed (the server refuses it): its Remove is
 *   disabled and described by the line under the list that says so. A Remove
 *   pressed while the list is read again that finds its passkey the only one
 *   left opens nothing and puts focus on that line.
 * - Add, rename and remove each end in a success toast, unless the host's
 *   `profileId` changed while the request was out (an account switched
 *   meanwhile), when the screen it would land on is another account's.
 */

export interface PasskeysViewProps {
  client: PasskeysClient;
  stepUpClient: StepUpClient;
  /**
   * Profile ID used for passkey enrolment. Required to surface the "Add a
   * passkey" button; without it, enrolment stays hidden and only the
   * list / rename / remove surface renders. A write that answers after it
   * changed raises no toast and moves no focus. The step-up sheet keeps an
   * emailed link's wait under it: a reload comes back to that wait only on the
   * same profile.
   */
  profileId?: string;
  /**
   * Executes the browser-side WebAuthn assertion for the step-up ceremony.
   * Kept caller-side so the host picks the WebAuthn wrapper.
   */
  runPasskeyCeremony?: RunPasskeyCeremony;
  /**
   * Executes the browser-side WebAuthn attestation ceremony for adding a
   * new passkey. Same caller-side pattern as `runPasskeyCeremony`.
   */
  runPasskeyRegistration?: RunPasskeyRegistration;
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
  /**
   * The list, read by the host (Musubi's page cache), which may draw it from
   * memory and read it again behind it. Read once, when the view mounts.
   * Omitted, the view reads `client.list()` itself.
   */
  read?: SettingsRead<PasskeySummary[]>;
}

function stepUpTitle(action: PendingAction): string | undefined {
  return action.kind === "delete" ? `Remove ${action.name}?` : undefined;
}

function stepUpCause(action: PendingAction): StepUpCause {
  switch (action.kind) {
    case "add":
      return { reason: "To add a passkey, confirm it's you." };
    case "rename":
      return { reason: `To rename ${action.name}, confirm it's you.` };
    case "delete":
      return {
        warning: "You'll need another credential to sign in. Confirm it's you to remove it.",
      };
  }
}

function friendlyLabel(p: PasskeySummary): string {
  if (p.label && p.label.trim().length > 0) return p.label;
  if (p.backupEligible) return "Synced passkey";
  return "Device passkey";
}

type PendingAction =
  | { kind: "rename"; id: string; label: string; name: string }
  | { kind: "delete"; id: string; name: string }
  | { kind: "add" };

function failureLine(action: PendingAction, e: unknown): FieldError & { rename: boolean } {
  if (action.kind === "rename") return { ...fieldError(describeAuthError(e), e), rename: true };
  if (action.kind === "delete") return { ...plainError(describeAuthError(e)), rename: false };
  return { ...plainError(describePasskeyError(e, "registration")), rename: false };
}

const GONE = "That passkey is no longer on your account.";

const LAST_PASSKEY = "You can't remove your last passkey.";

export function PasskeysView(props: PasskeysViewProps) {
  const [heading, setHeading] = createSignal<HTMLHeadingElement>();
  const [rule, setRule] = createSignal<HTMLParagraphElement>();
  const ruleId = createUniqueId();
  const renameButtons = new Map<string, HTMLButtonElement>();
  let mounted = true;
  onCleanup(() => {
    mounted = false;
  });
  const passkeys = props.read ?? ownRead(async () => (await props.client.list()).passkeys);
  const list = passkeys.value;
  const ids = createMemo(() => list()?.map((row) => row.id) ?? []);
  const rowById = (id: string) => list()?.find((row) => row.id === id);
  const lastOne = () => list()?.length === 1;
  const ruleShown = () =>
    passkeys.failure() === null &&
    list()?.length !== 0 &&
    !(list() === undefined && passkeys.rows?.() === 0);
  const [error, setError] = createSignal<(FieldError & { rename: boolean }) | null>(null);
  const errorId = createUniqueId();
  const renameError = () => (error()?.rename ? error() : null);
  const renameOnScreen = () => list()?.some((row) => row.id === editingId()) ?? false;
  const [busy, setBusy] = createSignal(false);
  const [checking, setChecking] = createSignal<string | null>(null);
  const [editingId, setEditingId] = createSignal<string | null>(null);
  const [draftLabel, setDraftLabel] = createSignal("");
  const canAdd = () => Boolean(props.profileId && props.runPasskeyRegistration);
  const [pending, setPending] = createSignal<PendingAction | null>(
    canAdd() && !props.passkeyOnly && hasPendingStepUp("passkey_register", props.profileId)
      ? { kind: "add" }
      : null,
  );

  function startEdit(p: PasskeySummary, field: () => HTMLInputElement | undefined) {
    setError(null);
    setDraftLabel(friendlyLabel(p));
    setEditingId(p.id);
    flush();
    field()?.focus();
    field()?.select();
  }

  function cancelEdit() {
    setEditingId(null);
    setDraftLabel("");
  }

  function closeEdit(id: string) {
    cancelEdit();
    focusRename(id);
  }

  function focusRename(id: string) {
    flush();
    const rename = renameButtons.get(id);
    if (rename?.isConnected) rename.focus();
  }

  const locked = () => busy() || pending() !== null || checking() !== null;

  async function onFreshRow(
    action: string,
    p: PasskeySummary,
    act: (fresh: PasskeySummary, rows: PasskeySummary[]) => void,
  ) {
    if (locked()) return;
    setError(null);
    setChecking(action);
    let rows: PasskeySummary[] | undefined;
    try {
      rows = await passkeys.settled();
    } finally {
      setChecking(null);
    }
    const fresh = rows?.find((row) => row.id === p.id);
    if (fresh && rows) {
      act(fresh, rows);
      return;
    }
    if (rows) setError({ ...plainError(GONE), rename: false });
    heading()?.focus();
  }

  function requestRename(p: PasskeySummary) {
    if (locked()) return;
    const label = draftLabel().trim();
    if (label.length === 0) return;
    if (label === friendlyLabel(rowById(p.id) ?? p)) {
      closeEdit(p.id);
      return;
    }
    void onFreshRow(`save:${p.id}`, p, (fresh) => {
      if (editingId() !== fresh.id) return;
      setPending({ kind: "rename", id: fresh.id, label, name: friendlyLabel(fresh) });
    });
  }

  function requestDelete(p: PasskeySummary) {
    void onFreshRow(`remove:${p.id}`, p, (fresh, rows) => {
      if (rows.length <= 1) {
        rule()?.focus();
        return;
      }
      setPending({ kind: "delete", id: fresh.id, name: friendlyLabel(fresh) });
    });
  }

  function requestAdd() {
    if (locked()) return;
    if (!canAdd()) return;
    setError(null);
    setPending({ kind: "add" });
  }

  async function handleStepUp(token: StepUpToken) {
    const action = pending();
    if (!action) return;
    setBusy(true);
    setError(null);
    const profileAtStart = props.profileId;
    const sameProfile = () => mounted && props.profileId === profileAtStart;
    let focusAfter: (() => void) | undefined;
    let finish: ((end: WriteEnd<PasskeySummary[]>) => void) | undefined;
    try {
      if (action.kind === "rename") {
        finish = passkeys.write();
        await props.client.rename({
          id: action.id,
          label: action.label,
          stepUpToken: token.token,
        });
        finish({
          outcome: (rows) =>
            rows.map((row) => (row.id === action.id ? { ...row, label: action.label } : row)),
        });
        cancelEdit();
        if (sameProfile()) {
          focusAfter = () => focusRename(action.id);
          toast.success("Passkey renamed");
        }
      } else if (action.kind === "delete") {
        finish = passkeys.write();
        await props.client.delete({
          id: action.id,
          stepUpToken: token.token,
        });
        finish({ outcome: (rows) => rows.filter((row) => row.id !== action.id) });
        if (sameProfile()) {
          focusAfter = () => heading()?.focus();
          toast.success("Passkey removed");
        }
      } else {
        const profileId = props.profileId!;
        const runRegistration = props.runPasskeyRegistration!;
        const options = await props.client.registerBegin({
          profileId,
          stepUpToken: token.token,
        });
        const attestation = await runRegistration(options);
        finish = passkeys.write();
        await props.client.registerComplete({
          profileId,
          attestation,
        });
        finish("unknown");
        if (sameProfile()) toast.success("Passkey added");
      }
    } catch (e) {
      (finish ?? passkeys.write())(finish ? writeEnd(e) : "unchanged");
      if (sameProfile()) setError(failureLine(action, e));
    } finally {
      setBusy(false);
      setPending(null);
      focusAfter?.();
    }
  }

  function cancelStepUp() {
    setPending(null);
  }

  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <h2
          ref={setHeading}
          tabindex="-1"
          class="text-ui-ink text-ui-md font-ui-title focus:outline-none"
        >
          Passkeys
        </h2>
        <Show when={canAdd()}>
          <Button size="sm" class="max-md:h-10" onClick={requestAdd} disabled={locked()}>
            Add a passkey
          </Button>
        </Show>
      </div>
      <Show when={(!error()?.rename || !renameOnScreen()) && error()}>
        {(line) => (
          <Notice tone="danger" size="inline" alert>
            {line().text}
          </Notice>
        )}
      </Show>
      <div aria-busy={passkeys.state() === "pending" ? "true" : undefined}>
        <Show when={passkeys.state() === "pending"}>
          <div class="flex flex-col gap-2">
            <For each={Array.from({ length: Math.max(1, passkeys.rows?.() ?? 1) })}>
              {() => <RowPlaceholder />}
            </For>
          </div>
        </Show>
        <Show when={passkeys.failure()}>
          {(failure) => (
            <LoadFailed
              lead="Your passkeys didn't load."
              error={failure().error}
              onRetry={passkeys.retry}
            />
          )}
        </Show>
        <Show when={list()?.length === 0}>
          <Notice tone="warn" size="sm">
            You don&apos;t have any passkeys yet.
          </Notice>
        </Show>
        <Show when={(list()?.length ?? 0) > 0}>
          <ul class="flex flex-col gap-2">
            <For each={ids()}>
              {(id) => {
                let field: HTMLInputElement | undefined;
                onCleanup(() => renameButtons.delete(id));
                return (
                  <Show when={rowById(id)}>
                    {(p) => (
                      <li>
                        <SettingsRow
                          name={
                            <>
                              {friendlyLabel(p())}
                              <Show when={p().backupEligible}>
                                <span class="text-ui-ink-secondary text-ui-xs ml-2 font-normal">
                                  (synced)
                                </span>
                              </Show>
                            </>
                          }
                          editing={editingId() === p().id}
                          editor={
                            <>
                              <Input
                                ref={field}
                                size="sm"
                                autocomplete="off"
                                value={draftLabel()}
                                maxlength={64}
                                readonly={checking() !== null}
                                onInput={(e) => setDraftLabel(e.currentTarget.value)}
                                onKeyDown={(e) => {
                                  if (e.isComposing) return;
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    requestRename(p());
                                  } else if (e.key === "Escape") {
                                    if (busy() || checking() !== null) return;
                                    e.preventDefault();
                                    e.stopPropagation();
                                    closeEdit(p().id);
                                  }
                                }}
                                aria-label="Passkey name"
                                aria-describedby={renameError() ? errorId : undefined}
                                aria-invalid={renameError()?.invalid ? "true" : undefined}
                              />
                              <Show when={renameError()}>
                                {(line) => (
                                  <Notice tone="danger" size="inline" alert id={errorId}>
                                    {line().text}
                                  </Notice>
                                )}
                              </Show>
                            </>
                          }
                          editorActions={
                            <>
                              <Button
                                variant="outline"
                                size="sm"
                                class="shrink-0 max-md:h-10"
                                onClick={() => requestRename(p())}
                                busy={checking() === `save:${p().id}`}
                                disabled={
                                  checking() !== `save:${p().id}` &&
                                  (locked() || draftLabel().trim().length === 0)
                                }
                              >
                                {checking() === `save:${p().id}` ? "Checking…" : "Save"}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                class="shrink-0 max-md:h-10"
                                onClick={() => closeEdit(p().id)}
                                disabled={busy() || checking() !== null}
                              >
                                Cancel
                              </Button>
                            </>
                          }
                          meta={[
                            `Added ${dayDate(Math.floor(p().createdAt))}`,
                            lastUsedLine(p().lastUsedAt),
                          ]}
                          actions={
                            <>
                              <Button
                                ref={(el: HTMLButtonElement) => renameButtons.set(id, el)}
                                variant="outline"
                                size="sm"
                                class="max-md:h-10"
                                onClick={() => startEdit(p(), () => field)}
                                disabled={locked()}
                                aria-label={`Rename ${friendlyLabel(p())}`}
                              >
                                Rename
                              </Button>
                              <Button
                                variant="outline"
                                size="sm"
                                class="max-md:h-10"
                                onClick={() => requestDelete(p())}
                                busy={checking() === `remove:${p().id}`}
                                disabled={
                                  checking() !== `remove:${p().id}` && (locked() || lastOne())
                                }
                                aria-describedby={lastOne() ? ruleId : undefined}
                                aria-label={`${checking() === `remove:${p().id}` ? "Checking" : "Remove"} ${friendlyLabel(p())}`}
                              >
                                {checking() === `remove:${p().id}` ? "Checking…" : "Remove"}
                              </Button>
                            </>
                          }
                        />
                      </li>
                    )}
                  </Show>
                );
              }}
            </For>
          </ul>
        </Show>
      </div>
      <Show when={ruleShown()}>
        <p
          ref={setRule}
          id={ruleId}
          tabindex="-1"
          class="text-ui-xs text-ui-ink-secondary focus:outline-none"
        >
          {LAST_PASSKEY}
        </p>
      </Show>
      <details class="text-ui-sm leading-ui-snug text-ui-ink-secondary mt-2">
        <summary class="text-ui-ink rounded-ui-sm focus-visible:ring-ui-focus cursor-pointer font-medium focus-visible:ring-2 focus-visible:outline-hidden max-md:py-3">
          Signing in somewhere new?
        </summary>
        <div class="mt-2 flex flex-col gap-2">
          <p>There are three ways onto a device that has no passkey yet:</p>
          <ul class="list-inside list-disc">
            <li>
              <span class="text-ui-ink font-medium">Backed-up passkey</span> — if your passkey is
              saved to iCloud Keychain, Google Password Manager, or a password manager, it's already
              available on your other signed-in devices.
            </li>
            <li>
              <span class="text-ui-ink font-medium">Cross-device sign-in</span> — on the sign-in
              screen choose the QR / nearby-device option your password manager offers, then approve
              it with your phone.
            </li>
            <li>
              <span class="text-ui-ink font-medium">Recovery code</span> — if you've lost access to
              every passkey, use a saved recovery code from the "Lost your passkey?" link on
              sign-in, then add a fresh passkey here.
            </li>
          </ul>
          <p>Once you're signed in there, use "Add a passkey" above to enrol that device.</p>
        </div>
      </details>
      <Show when={pending()}>
        {(action) => (
          <StepUpDialog
            client={props.stepUpClient}
            onToken={handleStepUp}
            onCancel={cancelStepUp}
            runPasskeyCeremony={props.runPasskeyCeremony}
            passkeyOnly={props.passkeyOnly}
            totpClient={props.totpClient}
            profileId={props.profileId}
            title={stepUpTitle(action())}
            {...stepUpCause(action())}
            purpose={action().kind === "add" ? "passkey_register" : "passkey_delete"}
          />
        )}
      </Show>
    </div>
  );
}

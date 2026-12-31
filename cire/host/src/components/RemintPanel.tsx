import Button from "@cire/ui/button";
import { cardBoxClass, cardClass } from "@cire/ui/card";
import { keepFocusThrough } from "@cire/ui/lib/panel-focus";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Fieldset } from "@shared/ui/ui/field";
import { Notice } from "@shared/ui/ui/notice";
import {
  createEffect,
  createSignal,
  createUniqueId,
  flush,
  For,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { isChangeInProgress } from "../lib/change-revision";
import { BLOCK_CHOSEN, BLOCK_IDLE } from "../lib/chosen-block";
import { CODE_STYLES } from "../lib/code-styles";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import {
  holdHouseholds,
  householdsAccessor,
  invalidateHouseholds,
  releaseHouseholds,
  rereadHouseholds,
} from "../lib/households-store";
import { haptic } from "../lib/touch-feedback";
import type { CodeStyle } from "../lib/wedding-summary";
import SectionIntro from "./SectionIntro";

const PANEL_CLASS = `${cardClass({ padding: "lg" })} gap-5`;
const CONFIRM_CLASS = `${cardBoxClass({ fill: "none", tone: "danger", nested: true })} bg-error/5 flex min-w-0 flex-col gap-3 p-4`;
const NOT_REMINTED = "Could not re-mint the codes. Please try again.";
const CHANGE_IN_PROGRESS = "Another change is being saved. Try again in a moment.";
const MAY_HAVE_REMINTED =
  "Some codes may have changed. Check them under “Invite message”, or re-mint again.";
const UNANSWERED_WAIT_MS = 5_000;

const codes = (count: number) => `${count} household ${count === 1 ? "code" : "codes"}`;

interface RemintPanelProps {
  weddingId: string;
  /** The codes changed, or may have: the message beside the panel reads them again. */
  onReminted?: () => void;
  /** Whether the message beside the panel says the households could not be read. */
  isUnreadBelow?: boolean;
}

/**
 * Owner-only control to re-mint every household's claim code onto a different
 * style. Reminting is destructive: it rotates every code and breaks any link a
 * guest was already given, so the panel warns when households have already been
 * sent their codes and requires an explicit confirm before firing.
 *
 * It counts every household `GET /households` lists, which are the ones the API
 * rotates, a deactivated one and one with no guests among them. It reads them
 * as it is drawn and again as the confirmation opens, which shows the counts it
 * has until that read answers. The message beside it draws from the same list.
 *
 * A re-mint refused because another change is being saved (`change_in_progress`)
 * has replaced no code: the panel says so and leaves the lists as they are. One
 * refused with any other 409, or that breaks (5xx), may have replaced some, so
 * the lists are marked stale and `onReminted` called as after one that worked.
 * One that is never answered may still be running: the
 * households are held for `UNANSWERED_WAIT_MS` before that, and read once more
 * as the confirmation closes after it.
 */
export default function RemintPanel(props: RemintPanelProps) {
  const { authFetch } = useAuth();
  const [targetStyle, setTargetStyle] = createSignal<CodeStyle>("simple");
  const [sharedCount, setSharedCount] = createSignal(0);
  const [householdCount, setHouseholdCount] = createSignal(0);
  const [loading, setLoading] = createSignal(true);
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const warningId = createUniqueId();
  const questionId = createUniqueId();
  let remintButton: HTMLButtonElement | undefined;
  let confirmation: HTMLFieldSetElement | undefined;
  const weddingId = untrack(() => props.weddingId);
  let recheck: ReturnType<typeof setTimeout> | undefined;
  let wasUnanswered = false;
  let isGone = false;
  const isUnread = () =>
    !loading() && !props.isUnreadBelow && householdsAccessor(props.weddingId)() === null;

  keepFocusThrough(
    confirming,
    () => confirmation,
    () => remintButton,
  );

  async function readHouseholds() {
    try {
      await rereadHouseholds(authFetch, props.weddingId);
    } catch (err) {
      if (isAuthExpired(err)) redirectToLogin();
    } finally {
      setLoading(false);
    }
  }

  onSettled(() => {
    void readHouseholds();
  });

  createEffect(
    () => (loading() ? null : householdsAccessor(props.weddingId)()),
    (rows) => {
      if (rows === null) return;
      setHouseholdCount(rows.length);
      setSharedCount(
        rows.filter((row) => row.codeSharedAt !== null || row.firstOpenedAt !== null).length,
      );
    },
  );

  function openConfirmation() {
    setConfirming(true);
    flush();
    confirmation?.focus();
    if (recheck === undefined) void readHouseholds();
  }

  function codesMayHaveChanged() {
    stopWaiting();
    invalidateGuests(props.weddingId);
    invalidateHouseholds(props.weddingId);
    guestListChanged(props.weddingId);
    props.onReminted?.();
  }

  function stopWaiting() {
    clearTimeout(recheck);
    recheck = undefined;
    releaseHouseholds(weddingId);
  }

  function goneUnanswered() {
    invalidateGuests(weddingId);
    guestListChanged(weddingId);
    if (isGone) return invalidateHouseholds(weddingId);
    holdHouseholds(weddingId);
    wasUnanswered = true;
    clearTimeout(recheck);
    recheck = setTimeout(codesMayHaveChanged, UNANSWERED_WAIT_MS);
  }

  function cancel() {
    haptic("dismiss");
    setConfirming(false);
    if (wasUnanswered && recheck === undefined) codesMayHaveChanged();
    wasUnanswered = false;
  }

  onCleanup(() => {
    isGone = true;
    stopWaiting();
  });

  async function remint() {
    if (busy()) return;
    setBusy(true);
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/remint")), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ codeStyle: targetStyle() }),
      });
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) {
        const refused = (await res.json().catch(() => null)) as { reason?: unknown } | null;
        const isBusyElsewhere = res.status === 409 && isChangeInProgress(refused);
        const mayHave = !isBusyElsewhere && (res.status === 409 || res.status >= 500);
        if (mayHave && recheck === undefined) codesMayHaveChanged();
        haptic("reject");
        toast.error(
          isBusyElsewhere ? CHANGE_IN_PROGRESS : mayHave ? MAY_HAVE_REMINTED : NOT_REMINTED,
        );
        return;
      }
      const body = (await res.json()) as { reminted: number };
      haptic("commit");
      toast.success(`Re-minted ${codes(body.reminted)}`);
      setConfirming(false);
      setSharedCount(0);
      wasUnanswered = false;
      codesMayHaveChanged();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      goneUnanswered();
      haptic("reject");
      toast.error(MAY_HAVE_REMINTED);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div class={PANEL_CLASS}>
      <SectionIntro
        title="Change the codes' style"
        description="Each household has a private code they enter to open your invite and RSVP. If you'd rather they were shorter and friendlier — or longer and harder to guess — switch the style here. Re-minting replaces every code, so any code you've already shared will stop working."
      />

      <Fieldset legend="New code style">
        <div class="flex flex-col gap-2 @lg/panel:flex-row">
          <For each={CODE_STYLES}>
            {(option) => (
              <label
                class={`rounded-ui-field bg-bg flex flex-1 cursor-pointer flex-col gap-1 border p-3 transition-[color,background-color,border-color,box-shadow] ${
                  targetStyle() === option.value ? BLOCK_CHOSEN : BLOCK_IDLE
                } ${busy() ? "opacity-40" : ""}`}
              >
                <span class="flex items-center gap-2">
                  <input
                    type="radio"
                    name="remintStyle"
                    value={option.value}
                    checked={targetStyle() === option.value}
                    disabled={busy()}
                    onChange={() => setTargetStyle(option.value)}
                  />
                  <span class="font-body text-text text-ui-base">{option.label}</span>
                </span>
                <span class="font-body text-text-muted text-ui-sm leading-ui-snug pl-6">
                  {option.recommended ? `${option.hint} Recommended.` : option.hint}
                </span>
              </label>
            )}
          </For>
        </div>
      </Fieldset>

      <Show when={!confirming()}>
        <Button
          ref={(el) => (remintButton = el)}
          variant="primary"
          class="self-start"
          onClick={openConfirmation}
          disabled={loading() || householdCount() === 0}
        >
          Re-mint all codes
        </Button>
      </Show>

      <Show when={confirming()}>
        <fieldset
          ref={(el) => (confirmation = el)}
          tabindex="-1"
          aria-labelledby={questionId}
          aria-describedby={warningId}
          class={CONFIRM_CLASS}
        >
          <div aria-live="polite" aria-atomic="true" class="contents">
            <div id={warningId} class="contents">
              <Show when={sharedCount() > 0}>
                <Notice tone="danger" size="inline">
                  {sharedCount() === 1
                    ? "1 household has already been sent its code. Re-minting will invalidate that code"
                    : `${sharedCount()} households have already been sent their codes. Re-minting will invalidate those codes`}{" "}
                  — anyone who already has a link will need the new one.
                </Notice>
              </Show>
            </div>
            <p id={questionId} class="font-body text-text text-ui-base">
              Re-mint {householdCount() === 1 ? "" : "all "}
              {codes(householdCount())} in the <span class="text-gold-ink">{targetStyle()}</span>{" "}
              style? This can&apos;t be undone.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-3">
            <Button
              variant="danger"
              onClick={() => void remint()}
              aria-disabled={busy() ? "true" : undefined}
            >
              {busy() ? "Re-minting…" : "Yes, re-mint"}
            </Button>
            <Button
              variant="subtle"
              type="button"
              onClick={cancel}
              aria-disabled={busy() ? "true" : undefined}
            >
              Cancel
            </Button>
          </div>
        </fieldset>
      </Show>

      <Show when={isUnread()}>
        <Notice size="inline" tone="danger" alert>
          Couldn&apos;t load your households. Refresh to try again.
        </Notice>
      </Show>
    </div>
  );
}

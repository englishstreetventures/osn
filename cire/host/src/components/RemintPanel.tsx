import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Fieldset } from "@shared/ui/ui/field";
import { heldWhileClosing, Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, createUniqueId, For, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { isChangeInProgress } from "../lib/change-revision";
import { BLOCK_CHOSEN, BLOCK_IDLE } from "../lib/chosen-block";
import { CODE_STYLES } from "../lib/code-styles";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { haptic } from "../lib/touch-feedback";
import type { CodeStyle } from "../lib/wedding-summary";
import SectionIntro from "./SectionIntro";

const PANEL_CLASS = `${cardClass({ padding: "lg" })} gap-5`;

interface RemintPanelProps {
  weddingId: string;
  /** Every code changed: the message beside the panel reads them again. */
  onReminted?: () => void;
}

interface GuestRow {
  familyId: string;
  publicId: string;
  codeSharedAt: number | null;
  firstOpenedAt: number | null;
}

/**
 * Owner-only control to re-mint every household's claim code onto a different
 * style. Reminting is destructive: it rotates every code and breaks any link a
 * guest was already given, so the panel warns when households have already been
 * sent their codes and requires an explicit confirm before firing.
 */
export default function RemintPanel(props: RemintPanelProps) {
  const { authFetch } = useAuth();
  const [targetStyle, setTargetStyle] = createSignal<CodeStyle>("simple");
  const [sharedCount, setSharedCount] = createSignal(0);
  const [familyCount, setFamilyCount] = createSignal(0);
  const [loading, setLoading] = createSignal(true);
  const [confirming, setConfirming] = createSignal(false);
  const [busy, setBusy] = createSignal(false);
  const titleId = createUniqueId();
  const warned = heldWhileClosing(() => (confirming() ? { sent: sharedCount() } : null));

  function cancel() {
    if (busy()) return;
    haptic("dismiss");
    setConfirming(false);
  }

  async function loadSharedCount() {
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/guests")));
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) return;
      const rows = (await res.json()) as GuestRow[];
      const byFamily = new Map<string, boolean>();
      for (const r of rows) {
        byFamily.set(
          r.familyId,
          byFamily.get(r.familyId) || r.codeSharedAt !== null || r.firstOpenedAt !== null,
        );
      }
      setFamilyCount(byFamily.size);
      setSharedCount(Array.from(byFamily.values()).filter(Boolean).length);
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
    } finally {
      setLoading(false);
    }
  }

  onSettled(() => {
    void loadSharedCount();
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
        haptic("reject");
        toast.error(
          isChangeInProgress(refused)
            ? "Another change is being saved. Try again in a moment."
            : "Could not re-mint the codes. Please try again.",
        );
        return;
      }
      invalidateGuests(props.weddingId);
      invalidateHouseholds(props.weddingId);
      guestListChanged(props.weddingId);
      const body = (await res.json()) as { reminted: number };
      haptic("commit");
      toast.success(
        `Re-minted ${body.reminted} household ${body.reminted === 1 ? "code" : "codes"}`,
      );
      setConfirming(false);
      setSharedCount(0);
      props.onReminted?.();
    } catch (err) {
      if (isAuthExpired(err)) return redirectToLogin();
      haptic("reject");
      toast.error("Could not re-mint the codes. Is the API running?");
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

      <Button
        variant="primary"
        class="self-start"
        onClick={() => setConfirming(true)}
        disabled={loading() || familyCount() === 0}
      >
        Re-mint all codes
      </Button>

      <Modal open={confirming()} onClose={cancel} labelledBy={titleId} class="w-full max-w-md">
        <Show when={warned()}>
          {(shown) => {
            let keep: HTMLButtonElement | undefined;
            onSettled(() => {
              keep?.focus();
            });
            return (
              <div class="flex flex-col gap-4">
                <p id={titleId} class="font-display text-text text-ui-md font-light">
                  {familyCount() === 1
                    ? "Re-mint the household code"
                    : `Re-mint all ${familyCount()} household codes`}{" "}
                  in the <span class="text-gold-ink">{targetStyle()}</span> style?
                </p>
                <Show when={shown().sent > 0}>
                  <Notice tone="danger">
                    {shown().sent === 1
                      ? "1 household has already been sent their code."
                      : `${shown().sent} households have already been sent their codes.`}{" "}
                    Re-minting will invalidate those codes — anyone who already has a link will need
                    the new one.
                  </Notice>
                </Show>
                <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                  This can&apos;t be undone.
                </p>
                <div class="flex flex-wrap justify-end gap-2">
                  <Button
                    ref={(el) => (keep = el)}
                    variant="quiet"
                    type="button"
                    autofocus
                    onClick={cancel}
                    disabled={busy()}
                  >
                    Cancel
                  </Button>
                  <Button
                    variant="danger"
                    type="button"
                    onClick={() => void remint()}
                    disabled={busy()}
                  >
                    {busy() ? "Re-minting…" : "Yes, re-mint"}
                  </Button>
                </div>
              </div>
            );
          }}
        </Show>
      </Modal>
    </div>
  );
}

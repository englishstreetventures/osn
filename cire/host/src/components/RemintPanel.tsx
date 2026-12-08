import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { toast } from "@shared/toast";
import { Fieldset } from "@shared/ui/ui/field";
import { createSignal, For, onSettled, Show } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { BLOCK_CHOSEN, BLOCK_IDLE } from "../lib/chosen-block";
import { guestListChanged } from "../lib/guest-list-changed";
import { invalidateGuests } from "../lib/guests-store";
import { invalidateHouseholds } from "../lib/households-store";
import { haptic } from "../lib/touch-feedback";
import type { CodeStyle } from "./CreateWeddingForm";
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

const STYLE_OPTIONS: { value: CodeStyle; label: string; hint: string }[] = [
  {
    value: "secure",
    label: "Secure",
    hint: "Longer codes that are harder to guess. Recommended.",
  },
  {
    value: "simple",
    label: "Simple",
    hint: "Shorter, friendlier codes — easy to read aloud or type.",
  },
];

/**
 * Owner-only control to re-mint every family's claim code onto a different
 * style. Reminting is destructive: it rotates every code and breaks any link a
 * guest was already given, so the panel warns when families have already been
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

  async function loadSharedCount() {
    try {
      const res = await authFetch(apiUrl(weddingPath(props.weddingId, "/guests")));
      if (res.status === 401) return redirectToLogin();
      if (!res.ok) return;
      const rows = (await res.json()) as GuestRow[];
      // Dedupe to families (guest rows repeat per member). A family is "out
      // there" — and thus loses its code on remint — if the organiser has copied
      // its message (codeSharedAt) OR a guest has actually opened it
      // (firstOpenedAt); either means someone may already hold the live link.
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
      // A failed count just means the warning is omitted — the remint endpoint
      // is still authoritative.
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
        haptic("reject");
        toast.error("Could not re-mint the codes. Please try again.");
        return;
      }
      // Every code just changed, so the cached rosters now hold dead codes:
      // without this, Guests → Households would copy them until a reload.
      invalidateGuests(props.weddingId);
      invalidateHouseholds(props.weddingId);
      // The RSVP replies carry each household's code too.
      guestListChanged(props.weddingId);
      const body = (await res.json()) as { reminted: number };
      haptic("commit");
      toast.success(`Re-minted ${body.reminted} family codes`);
      setConfirming(false);
      // The new codes start un-shared.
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
        title="Change the code style"
        description="Each household has a private code they enter to open your invite and RSVP. If you'd rather they were shorter and friendlier — or longer and harder to guess — switch the style here. Re-minting replaces every code, so any code you've already shared will stop working."
      />

      <Fieldset legend="New code style">
        <div class="flex flex-col gap-2 @lg/panel:flex-row">
          <For each={STYLE_OPTIONS}>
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
                  {option.hint}
                </span>
              </label>
            )}
          </For>
        </div>
      </Fieldset>

      <Show when={!confirming()}>
        <Button
          variant="primary"
          class="self-start"
          onClick={() => setConfirming(true)}
          disabled={loading() || familyCount() === 0}
        >
          Re-mint all codes
        </Button>
      </Show>

      <Show when={confirming()}>
        <div class="border-error/30 bg-error/5 flex flex-col gap-3 rounded-sm border p-4">
          <Show when={sharedCount() > 0}>
            <p class="font-body text-error text-ui-base leading-ui-normal">
              {sharedCount() === 1
                ? "1 family has already been sent their code."
                : `${sharedCount()} families have already been sent their codes.`}{" "}
              Re-minting will invalidate those codes — anyone who already has a link will need the
              new one.
            </p>
          </Show>
          <p class="font-body text-text text-ui-base">
            Re-mint all {familyCount()} family codes in the{" "}
            <span class="text-gold-ink">{targetStyle()}</span> style? This can&apos;t be undone.
          </p>
          <div class="flex flex-wrap items-center gap-3">
            <Button variant="danger" onClick={() => void remint()} disabled={busy()}>
              {busy() ? "Re-minting…" : "Yes, re-mint"}
            </Button>
            <Button
              variant="subtle"
              type="button"
              onClick={() => {
                haptic("dismiss");
                setConfirming(false);
              }}
              disabled={busy()}
            >
              Cancel
            </Button>
          </div>
        </div>
      </Show>
    </div>
  );
}

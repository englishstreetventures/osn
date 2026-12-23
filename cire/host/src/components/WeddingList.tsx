import Button, { buttonClass } from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import Eyebrow from "@cire/ui/eyebrow";
import { useAuth } from "@shared/rp-auth/solid";
import { Notice } from "@shared/ui/ui/notice";
import { createSignal, For, Show } from "solid-js";

import { isAuthExpired, redirectToLogin } from "../lib/api";
import { restoreUntilLabel, restoreWedding } from "../lib/wedding-lifecycle";
import type { DeletedWeddingSummary, WeddingSummary } from "../lib/wedding-summary";
import { Plus } from "./icons";
import { warmSetup } from "./setup/load-setup";

const DELETED_ROW_CLASS = `${cardClass({ padding: "sm", fill: "none" })} flex-row flex-wrap items-center justify-between`;

/**
 * Landing view for the organiser portal: lists every wedding the signed-in
 * organiser hosts and lets them open one or plan a new one. Selecting a
 * wedding is client-side island state (the parent renders the dashboard for the
 * chosen id) — no page navigation, so the auth context survives.
 */
export default function WeddingList(props: {
  weddings: WeddingSummary[];
  /** The organiser's own deleted weddings that can still be restored. */
  deleted?: DeletedWeddingSummary[];
  onSelect: (wedding: WeddingSummary) => void;
  /** Open setup at its first page, for a wedding not made yet. */
  onPlan: () => void;
  /** A restore went through. */
  onRestored?: (weddingId: string) => void;
  /** The wedding can no longer be restored; drop it from the list. */
  onRestoreExpired?: (weddingId: string) => void;
}) {
  const isEmpty = () => props.weddings.length === 0;

  return (
    <div class="flex flex-col gap-8">
      <Show when={isEmpty()}>
        <div class="border-border bg-surface/30 flex flex-col items-start gap-4 rounded-sm border p-6">
          <p class="text-text-muted text-ui-base">
            You don&apos;t host any weddings yet. Plan your first one to start adding guests,
            events, and the invite.
          </p>
          <Button
            variant="primary"
            type="button"
            data-plan-wedding
            onClick={() => props.onPlan()}
            onPointerEnter={warmSetup}
            onFocus={warmSetup}
          >
            Plan your wedding
          </Button>
        </div>
      </Show>

      <Show when={!isEmpty()}>
        <div class="auto-grid auto-rows-fr [--auto-grid-min:20rem]">
          <ul class="contents">
            <For each={props.weddings}>
              {(wedding) => (
                <li class="flex">
                  <Button
                    variant="tile"
                    size="lg"
                    type="button"
                    onClick={() => props.onSelect(wedding)}
                    onPointerEnter={() => wedding.setup && warmSetup()}
                    onFocus={() => wedding.setup && warmSetup()}
                    class="group relative flex w-full flex-col overflow-hidden text-left whitespace-normal"
                  >
                    <span
                      aria-hidden="true"
                      class="bg-gold absolute inset-y-0 left-0 w-0.5 origin-top scale-y-0 transition-transform duration-(--dur-fast) ease-(--ease-out) group-hover:scale-y-100"
                    />
                    <span class="font-display text-text text-ui-lg leading-ui-tight font-light">
                      {wedding.displayName}
                    </span>
                    <span class="text-text-muted text-ui-xs tracking-ui-widest mt-1 uppercase">
                      {wedding.slug}
                    </span>
                    <span class="font-body text-text-muted group-hover:text-gold-ink text-ui-sm transition-ui-colors mt-2 flex items-center gap-2 duration-(--dur-fast) ease-(--ease-out)">
                      Open dashboard
                      <span
                        aria-hidden="true"
                        class="transition-transform duration-(--dur-fast) ease-(--ease-out) group-hover:translate-x-1"
                      >
                        →
                      </span>
                    </span>
                  </Button>
                </li>
              )}
            </For>
          </ul>
          <div class="flex">
            <PlanAnother onClick={() => props.onPlan()} />
          </div>
        </div>
      </Show>

      <Show when={(props.deleted ?? []).length > 0}>
        <RecentlyDeleted
          deleted={props.deleted ?? []}
          onRestored={(id) => props.onRestored?.(id)}
          onRestoreExpired={(id) => props.onRestoreExpired?.(id)}
        />
      </Show>
    </div>
  );
}

function RecentlyDeleted(props: {
  deleted: DeletedWeddingSummary[];
  onRestored: (weddingId: string) => void;
  onRestoreExpired: (weddingId: string) => void;
}) {
  const { authFetch } = useAuth();
  const [busyId, setBusyId] = createSignal<string | null>(null);
  const [error, setError] = createSignal<string | null>(null);

  async function restore(wedding: DeletedWeddingSummary) {
    if (busyId()) return;
    setBusyId(wedding.id);
    setError(null);
    try {
      const outcome = await restoreWedding(authFetch, wedding.id);
      if (outcome.ok) {
        props.onRestored(wedding.id);
        return;
      }
      setError(outcome.message);
      if (outcome.gone) props.onRestoreExpired(wedding.id);
    } catch (err) {
      if (isAuthExpired(err)) {
        redirectToLogin();
        return;
      }
      setError("Could not restore the wedding. Check your connection and try again.");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <section aria-labelledby="recently-deleted-title" class="flex flex-col gap-3">
      <Eyebrow as="h2" id="recently-deleted-title" tone="muted">
        Recently deleted
      </Eyebrow>
      <Show when={error()}>
        {(message) => (
          <Notice tone="danger" alert>
            {message()}
          </Notice>
        )}
      </Show>
      <ul class="flex flex-col gap-2">
        <For each={props.deleted}>
          {(wedding) => (
            <li class={DELETED_ROW_CLASS}>
              <span class="flex flex-col">
                <span class="font-display text-text text-ui-md font-light">
                  {wedding.displayName}
                </span>
                <span class="font-body text-text-muted text-ui-sm">
                  Deleted — you can restore it until {restoreUntilLabel(wedding.restoreUntil)}.
                </span>
              </span>
              <Button
                variant="outline"
                type="button"
                disabled={busyId() !== null}
                onClick={() => void restore(wedding)}
              >
                {busyId() === wedding.id ? "Restoring…" : "Restore"}
              </Button>
            </li>
          )}
        </For>
      </ul>
    </section>
  );
}

function PlanAnother(props: { onClick: () => void }) {
  return (
    <button
      type="button"
      data-plan-wedding
      onClick={() => props.onClick()}
      onPointerEnter={warmSetup}
      onFocus={warmSetup}
      class={`${buttonClass({ variant: "dashed", size: "lg" })} rounded-ui-field w-full flex-col gap-2 py-6`}
    >
      <Plus aria-hidden="true" strokeWidth={1.75} class="size-4.5" />
      Plan another wedding
    </button>
  );
}

import Button from "@cire/ui/button";
import { cardClass } from "@cire/ui/card";
import { useAuth } from "@shared/rp-auth/solid";
import { Meter } from "@shared/ui/ui/meter";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, createSignal, For, Show, untrack } from "solid-js";

import { apiUrl, isAuthExpired, redirectToLogin, weddingPath } from "../lib/api";
import { ensureEventsLoaded, type EventRow, eventsAccessor } from "../lib/events-store";
import { ensureGuestsLoaded, guestsAccessor, type OrganiserGuestRow } from "../lib/guests-store";
import { isHeroEmpty, isStoryEmpty } from "../lib/invite-emptiness";
import { ensureInviteLoaded, inviteAccessor } from "../lib/invite-store";
import type { InviteCustomisation } from "./invite/model";

const GUIDE_CLASS = `${cardClass({ tone: "accent", padding: "lg" })} relative gap-5`;

/** localStorage key for "this organiser dismissed the getting-started checklist
 *  for this wedding". Per-wedding so dismissing one wedding's guide leaves the
 *  others intact. */
function dismissKey(weddingId: string): string {
  return `cire:getting-started-dismissed:${weddingId}`;
}

function readDismissed(weddingId: string): boolean {
  if (typeof localStorage === "undefined") return false;
  try {
    return localStorage.getItem(dismissKey(weddingId)) === "1";
  } catch {
    // Private-mode / disabled storage — treat as not dismissed (fail visible).
    return false;
  }
}

function writeDismissed(weddingId: string, dismissed: boolean): void {
  if (typeof localStorage === "undefined") return;
  try {
    if (dismissed) localStorage.setItem(dismissKey(weddingId), "1");
    else localStorage.removeItem(dismissKey(weddingId));
  } catch {
    // No-op if storage is unavailable; the in-memory signal still drives the UI
    // for this session.
  }
}

/**
 * The dashboard's "what do I do next" guide — a four-step checklist that reflects
 * the wedding's REAL state (events imported, guests imported, invite customised,
 * codes shared), so a first-time organiser is led through the flow in order and
 * an established one sees a quiet "all set" summary instead.
 *
 * Each step's `done` is derived from data the dashboard already serves; the panel
 * fetches its own snapshot once so it stays decoupled from the tab components.
 * Clicking a step jumps to the matching tab via the parent's `onJump` (which
 * updates the URL hash through the shared dashboard-route scheme) — no new
 * navigation model.
 *
 * The checklist can be dismissed (an X, top-right); the choice is persisted per
 * wedding in localStorage and a small "Show getting started" affordance brings
 * it back. The data-derived done-state logic is unchanged by dismissal.
 */

interface Snapshot {
  eventCount: number;
  familyCount: number;
  sharedFamilyCount: number;
  inviteCustomised: boolean;
}

interface Step {
  key: string;
  /** The tab hash this step links to. */
  tab: "events" | "guests" | "invite";
  label: string;
  /** What the step achieves, in plain terms — shown when not yet done. */
  todo: string;
  /** A reassuring one-liner once the step is complete. */
  done: string;
  complete: boolean;
}

export default function GettingStarted(props: {
  weddingId: string;
  onJump: (tab: string) => void;
}) {
  const { authFetch } = useAuth();

  // Dismissal is per-wedding and persisted in localStorage, so an organiser who
  // doesn't want the checklist can hide it and have it stay hidden across
  // reloads — with a small "Show getting started" affordance to bring it back.
  // Seeded from storage so a hard refresh respects a prior dismissal.
  const [dismissed, setDismissed] = createSignal(readDismissed(props.weddingId));

  function dismiss() {
    setDismissed(true);
    writeDismissed(props.weddingId, true);
  }
  function restore() {
    setDismissed(false);
    writeDismissed(props.weddingId, false);
  }

  // Each read through its cache: the Overview has usually read the events and
  // the guests already, and a fresh value sends nothing. Nothing shows until
  // all three have settled.
  let signedOut = false;
  const read = async <T,>(path: string): Promise<T> => {
    const res = await authFetch(apiUrl(weddingPath(props.weddingId, path)));
    if (res.status === 401) {
      signedOut = true;
      redirectToLogin();
      throw new Error("unauthenticated");
    }
    if (!res.ok) throw new Error(`${path} ${res.status}`);
    return (await res.json()) as T;
  };
  const events = eventsAccessor(props.weddingId);
  const guests = guestsAccessor(props.weddingId);
  const invite = inviteAccessor(props.weddingId);
  const [settled, setSettled] = createSignal(
    untrack(() => events() !== null && guests() !== null && invite() !== null),
  );
  // A read that failed hides the guide, rather than counting what it never got
  // as empty and showing a half-done checklist. The guide is all a new
  // wedding's home holds, so a notice says so in its place, unless the
  // organiser is being sent to sign in.
  const [failed, setFailed] = createSignal(false);
  const [failureShown, setFailureShown] = createSignal(false);
  void (async () => {
    const results = await Promise.allSettled([
      ensureEventsLoaded(props.weddingId, () => read<EventRow[]>("/events")),
      ensureGuestsLoaded(props.weddingId, () => read<OrganiserGuestRow[]>("/guests")),
      ensureInviteLoaded(props.weddingId, () => read<InviteCustomisation>("/invite")),
    ]);
    for (const result of results) {
      if (result.status === "rejected" && isAuthExpired(result.reason)) {
        signedOut = true;
        redirectToLogin();
      }
    }
    const anyFailed = results.some((result) => result.status === "rejected");
    setFailed(anyFailed);
    setFailureShown(anyFailed && !signedOut);
    setSettled(true);
  })();

  // Nullable on purpose: the panel hides itself until the reads settle (the
  // `<Show when={snapshot()}>` below), rather than pretending to a snapshot
  // it does not have yet.
  const snapshot = createMemo<Snapshot | null>(() => {
    if (!settled() || failed()) return null;
    // Guest rows repeat per family member — dedupe to families, and a family
    // counts as "sent" if any of its rows carries a codeSharedAt.
    const sharedByFamily = new Map<string, boolean>();
    for (const g of guests() ?? []) {
      sharedByFamily.set(g.familyId, sharedByFamily.get(g.familyId) || g.codeSharedAt !== null);
    }
    // The invite counts as "customised" once the hero or Our Story has content.
    // A section switched off still counts: this step asks whether the
    // organiser has made the invite their own, not what a guest sees now.
    const body = invite();
    const inviteCustomised = body ? !isHeroEmpty(body.hero) || !isStoryEmpty(body.story) : false;
    return {
      eventCount: (events() ?? []).length,
      familyCount: sharedByFamily.size,
      sharedFamilyCount: Array.from(sharedByFamily.values()).filter(Boolean).length,
      inviteCustomised,
    };
  });

  const steps = createMemo<Step[]>(() => {
    const s = snapshot();
    if (!s) return [];
    return [
      {
        key: "events",
        tab: "events",
        label: "Add your events",
        todo: "Import the events sheet so guests can see the ceremony, reception, and more.",
        done: `${s.eventCount} ${s.eventCount === 1 ? "event" : "events"} added.`,
        complete: s.eventCount > 0,
      },
      {
        key: "guests",
        tab: "guests",
        label: "Add your guests",
        todo: "Import the guests sheet to group households and assign who's invited to what.",
        done: `${s.familyCount} ${s.familyCount === 1 ? "household" : "households"} on the list.`,
        complete: s.familyCount > 0,
      },
      {
        key: "invite",
        tab: "invite",
        label: "Customise the invite",
        todo: "Add a hero photo, your story, and your colours — or keep the elegant default.",
        done: "Your personal touches are live.",
        complete: s.inviteCustomised,
      },
      {
        key: "share",
        tab: "guests",
        label: "Share the codes",
        todo: "Copy each household's invite message and send it however you like.",
        done: `${s.sharedFamilyCount} of ${s.familyCount} ${s.familyCount === 1 ? "household" : "households"} sent.`,
        complete: s.familyCount > 0 && s.sharedFamilyCount === s.familyCount,
      },
    ];
  });

  const completed = createMemo(() => steps().filter((s) => s.complete).length);
  const total = createMemo(() => steps().length);
  const allDone = createMemo(() => total() > 0 && completed() === total());
  // The first step that still needs doing — the one "next action" we nudge toward.
  const nextStep = createMemo(() => steps().find((s) => !s.complete));

  return (
    <>
      <Show when={failureShown()}>
        <Notice tone="danger" size="sm" alert>
          Couldn't load your getting-started steps. Refresh to try again.
        </Notice>
      </Show>
      <Show when={snapshot()}>
        {/* Dismissed ⇒ collapse to a quiet "Show getting started" affordance the
          organiser can use to bring the checklist back. */}
        <Show when={dismissed()}>
          <div class="flex justify-end">
            <Button variant="subtle" size="sm" type="button" onClick={restore}>
              Show getting started
            </Button>
          </div>
        </Show>

        <Show when={!dismissed()}>
          <section aria-label="Getting started" class={GUIDE_CLASS}>
            {/* Dismiss (X) — top-right, so an organiser who doesn't want the guide
            can hide it; the choice persists per wedding in localStorage. */}
            <Button
              variant="bar"
              size="icon"
              type="button"
              onClick={dismiss}
              aria-label="Dismiss getting started"
              title="Dismiss getting started"
              class="absolute top-3 right-3"
            >
              <span aria-hidden="true">✕</span>
            </Button>

            <div class="flex flex-wrap items-end justify-between gap-x-6 gap-y-2 pr-8">
              <div class="flex flex-col gap-1">
                <h2 class="font-display text-text text-ui-lg font-light">
                  {allDone() ? "Everything's ready for your guests" : "Four steps to your invite"}
                </h2>
                <Show when={!allDone() && nextStep()}>
                  {(step) => (
                    <p class="font-body text-text-muted text-ui-sm leading-ui-normal">
                      Next: <span class="text-text">{step().todo}</span>
                    </p>
                  )}
                </Show>
              </div>
              {/* Read out, not hidden. The rail beneath used to carry the count in
              its own `aria-valuenow`; the shared Meter reports a percentage
              instead, so "two of four" now lives here or nowhere. */}
              <span class="font-body text-gold-ink text-ui-sm tracking-ui-wider shrink-0 uppercase tabular-nums">
                {completed()} / {total()} done
              </span>
            </div>

            {/* A thin progress rail — a single calm indicator of how far along the
            couple are. The shared Meter, so this bar and the Overview's read the
            same and animate on a transform rather than a width. */}
            <Meter value={completed()} max={total()} label="Setup progress" />

            <ol class="auto-grid [--auto-grid-gap:0.625rem]">
              <For each={steps()}>
                {(step, i) => (
                  <li>
                    <Button
                      variant="tile"
                      size="sm"
                      type="button"
                      onClick={() => props.onJump(step.tab)}
                      data-complete={step.complete ? "true" : "false"}
                      // Each step wraps inside its tile and starts at the left
                      // edge: `Button` holds a label to one centred line.
                      class="group flex w-full items-start justify-start text-left whitespace-normal"
                    >
                      <StepMarker n={i() + 1} complete={step.complete} />
                      <span class="flex flex-col gap-0.5">
                        <span
                          class={[
                            "font-body text-ui-base",
                            {
                              "text-text": !step.complete,
                              "text-text-muted": step.complete,
                            },
                          ]}
                        >
                          {step.label}
                        </span>
                        <span class="font-body text-text-muted text-ui-sm leading-ui-snug font-normal">
                          {step.complete ? step.done : step.todo}
                        </span>
                      </span>
                    </Button>
                  </li>
                )}
              </For>
            </ol>
          </section>
        </Show>
      </Show>
    </>
  );
}

/**
 * The numbered/checked marker leading each step. A gold check when done, a
 * hollow numbered ring while pending — so progress is legible at a glance.
 */
function StepMarker(props: { n: number; complete: boolean }) {
  return (
    <span
      aria-hidden="true"
      class={[
        "font-body text-ui-sm transition-ui-colors mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full border duration-(--dur-fast) ease-(--ease-out)",
        {
          "border-gold bg-gold text-on-gold": props.complete,
          "border-gold/40 text-gold-ink group-hover:border-gold/70": !props.complete,
        },
      ]}
    >
      {props.complete ? "✓" : props.n}
    </span>
  );
}

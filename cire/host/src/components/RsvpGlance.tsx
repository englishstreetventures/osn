import { DIETARY_PRESETS, presetLabel } from "@cire/dietary";
import Disclosure from "@cire/ui/disclosure";
import { createMemo, For, Show } from "solid-js";

import type { RsvpEvent } from "../lib/rsvps-store";
import { SidePanel } from "./Bench";
import { type MarkTone, StatusDot } from "./StatusMark";

const FIGURES = [
  { label: "Attending", of: "attending", tone: "yes", fill: "bg-status-yes" },
  { label: "Maybe", of: "maybe", tone: "maybe", fill: "bg-status-maybe" },
  { label: "Declined", of: "declined", tone: "no", fill: "bg-status-no" },
  { label: "No reply", of: "noResponse", tone: "none", fill: "bg-border" },
] as const satisfies readonly {
  label: string;
  of: keyof RsvpEvent;
  tone: MarkTone;
  fill: string;
}[];

/** One event's replies in figures, for the column beside the guests. */
export function ReplyCounts(props: { event: RsvpEvent }) {
  return (
    <SidePanel title="Replies" sub={`${props.event.invited} invited`}>
      <div
        data-skeleton="block"
        class="flex h-2 gap-px overflow-hidden rounded-full"
        aria-hidden="true"
      >
        <For each={FIGURES}>
          {(figure) => (
            <span class={figure.fill} style={{ flex: `${props.event[figure.of]} 0 0` }} />
          )}
        </For>
      </div>
      <dl class="font-body text-text-muted text-ui-sm grid grid-cols-1 gap-x-6 gap-y-1.5 @sm/side:grid-cols-2">
        <For each={FIGURES}>
          {(figure) => (
            <div class="flex items-center justify-between gap-2">
              <dt class="flex items-center gap-2">
                <StatusDot tone={figure.tone} />
                {figure.label}
              </dt>
              <dd class="text-text font-ui-mono">{props.event[figure.of]}</dd>
            </div>
          )}
        </For>
      </dl>
    </SidePanel>
  );
}

const OTHER = "other";
const ORDER = new Map<string, number>(DIETARY_PRESETS.map((key, i) => [key, i]));
const orderOf = (key: string) => (key === OTHER ? Infinity : (ORDER.get(key) ?? ORDER.size));

/**
 * What the caterer has to know of those who are coming: how many have each
 * need, and every note in the guest's own words. Nothing is left out for room:
 * a need or a note not shown here is a guest with nothing to eat.
 */
export function ForTheCaterer(props: { event: RsvpEvent }) {
  const coming = createMemo(() =>
    props.event.guests.filter((guest) => guest.status === "attending"),
  );
  const needs = createMemo(() => {
    const counts = new Map<string, number>();
    for (const guest of coming()) {
      for (const key of new Set(guest.dietaryPresets)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts]
      .filter(([key]) => presetLabel(key) !== "")
      .toSorted(
        ([a, n], [b, m]) =>
          Number(a === OTHER) - Number(b === OTHER) || m - n || orderOf(a) - orderOf(b),
      );
  });
  const notes = createMemo(() => coming().filter((guest) => guest.dietary.trim() !== ""));
  const none = () => needs().length === 0 && notes().length === 0;
  return (
    <div class="font-body text-text-muted text-ui-sm flex flex-col gap-3">
      <Show
        when={!none()}
        fallback={
          <p>
            {coming().length === 0
              ? "Nobody is attending yet."
              : `No needs given by the ${coming().length} attending.`}
          </p>
        }
      >
        <p>Dietary needs of the {coming().length} attending</p>
        <Show when={needs().length > 0}>
          <dl class="grid grid-cols-1 gap-x-6 gap-y-1.5 @sm/side:grid-cols-2">
            <For each={needs()}>
              {([key, count]) => (
                <div class="flex justify-between gap-2">
                  <dt class="min-w-0 wrap-anywhere">{presetLabel(key)}</dt>
                  <dd class="text-text font-ui-mono">{count}</dd>
                </div>
              )}
            </For>
          </dl>
        </Show>
        <Show when={notes().length > 0}>
          <ul
            aria-label="Notes"
            class={[
              "flex flex-col gap-2",
              { "border-border/60 border-t pt-3": needs().length > 0 },
            ]}
          >
            <For each={notes()}>
              {(guest) => (
                <li dir="auto" class="wrap-anywhere">
                  <span class="text-text block">
                    {guest.firstName} {guest.lastName}
                  </span>
                  {guest.dietary.trim()}
                </li>
              )}
            </For>
          </ul>
        </Show>
      </Show>
    </div>
  );
}

const CATERER = "For the caterer";

/** What the column beside the guests holds while no reply is open. */
export function RsvpGlance(props: { event: RsvpEvent }) {
  return (
    <div class="@container/side flex flex-col gap-4">
      <ReplyCounts event={props.event} />
      <SidePanel title={CATERER}>
        <ForTheCaterer event={props.event} />
      </SidePanel>
    </div>
  );
}

/** The same above the guests where there is no column: a line of counts, and
 *  the caterer's list folded to its name. */
export function RsvpGlanceLine(props: { event: RsvpEvent }) {
  const counts = [
    ["Attending", "attending"],
    ["Declined", "declined"],
    ["Maybe", "maybe"],
    ["No reply", "noResponse"],
    ["Invited", "invited"],
  ] as const satisfies readonly (readonly [string, keyof RsvpEvent])[];
  return (
    <div class="@container/side flex flex-col gap-4">
      <dl class="tight:hidden font-body text-text-muted text-ui-sm flex flex-wrap gap-x-4 gap-y-1">
        <For each={counts}>
          {([label, of]) => (
            <div class="flex items-center gap-1.5">
              <dt class={["tracking-ui-wider uppercase", { "text-gold-ink": of === "attending" }]}>
                {label}
              </dt>
              <dd class="text-text font-ui-mono">{props.event[of]}</dd>
            </div>
          )}
        </For>
      </dl>
      <Disclosure summary={CATERER}>
        <ForTheCaterer event={props.event} />
      </Disclosure>
    </div>
  );
}

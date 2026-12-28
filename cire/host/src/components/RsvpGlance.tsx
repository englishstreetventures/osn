import { DIETARY_PRESETS, presetLabel } from "@cire/dietary";
import Disclosure from "@cire/ui/disclosure";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, For, Show } from "solid-js";

import type { RsvpFilterGuest } from "../lib/rsvp-filter";
import type { RsvpEvent } from "../lib/rsvps-store";
import { SidePanel } from "./Bench";
import { type MarkTone, StatusDot } from "./StatusMark";

const FIGURES = [
  { label: "Attending", of: "attending", tone: "yes" },
  { label: "Declined", of: "declined", tone: "no" },
  { label: "Maybe", of: "maybe", tone: "maybe" },
  { label: "No reply", of: "noResponse", tone: "none" },
] as const satisfies readonly { label: string; of: keyof RsvpEvent; tone: MarkTone }[];

const PARTS = [
  { of: "attending", look: "split-yes" },
  { of: "declined", look: "split-no" },
  { of: "maybe", look: "split-maybe" },
] as const satisfies readonly { of: keyof RsvpEvent; look: string }[];

/** One event's replies in figures, for the column beside the guests. In the
 *  bar over them, the guests still to answer are the part left empty. */
export function ReplyCounts(props: { event: RsvpEvent }) {
  return (
    <SidePanel title="Replies" sub={`${props.event.invited} invited`}>
      <div
        data-skeleton="block"
        data-reply-bar
        class="border-border-strong bg-surface-sunk rounded-ui-pill flex h-3 overflow-clip border"
        aria-hidden="true"
      >
        <For each={PARTS}>
          {(part) => (
            <Show when={props.event[part.of] > 0}>
              <span
                data-part={part.of}
                class={`${part.look} border-border-strong min-w-1.5 border-r last:border-r-0`}
                style={{ flex: `${props.event[part.of]} 1 0` }}
              />
            </Show>
          )}
        </For>
        <Show when={props.event.noResponse > 0}>
          <span data-part="noResponse" style={{ flex: `${props.event.noResponse} 1 0` }} />
        </Show>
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

const hasNeeds = (guest: RsvpFilterGuest) =>
  guest.dietary.trim() !== "" || guest.dietaryPresets.some((key) => presetLabel(key) !== "");

function catererList(event: () => RsvpEvent) {
  const coming = createMemo(() => event().guests.filter((guest) => guest.status === "attending"));
  const told = createMemo(() => coming().filter((guest) => guest.toldToCaterer));
  const leftOut = createMemo(
    () => coming().filter((guest) => !guest.toldToCaterer && hasNeeds(guest)).length,
  );
  const needs = createMemo(() => {
    const counts = new Map<string, number>();
    for (const guest of told()) {
      for (const key of new Set(guest.dietaryPresets)) counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    return [...counts]
      .filter(([key]) => presetLabel(key) !== "")
      .toSorted(
        ([a, n], [b, m]) =>
          Number(a === OTHER) - Number(b === OTHER) || m - n || orderOf(a) - orderOf(b),
      );
  });
  const notes = createMemo(() => told().filter((guest) => guest.dietary.trim() !== ""));
  const none = () => needs().length === 0 && notes().length === 0;
  const those = () => (coming().length === 1 ? "the one guest" : `the ${coming().length}`);
  const about = () => (none() ? undefined : `Dietary needs of ${those()} attending`);
  const empty = () => {
    if (!none()) return undefined;
    if (coming().length === 0) return "Nobody is attending yet.";
    return leftOut() > 0 ? undefined : `No needs given by ${those()} attending.`;
  };
  return { needs, notes, leftOut, about, empty };
}

function CatererList(props: { list: ReturnType<typeof catererList>; about?: string }) {
  const { needs, notes, leftOut, empty } = props.list;
  return (
    <div class="font-body text-text-muted text-ui-sm flex flex-col gap-3">
      <Show when={props.about ?? empty()}>{(words) => <p>{words()}</p>}</Show>
      <Show when={needs().length > 0}>
        <dl class="grid grid-cols-1 gap-x-6 gap-y-1.5 @sm/side:grid-cols-2">
          <For each={needs()} keyed={([key]) => key}>
            {(need) => (
              <div class="flex justify-between gap-2">
                <dt class="min-w-0 wrap-anywhere">{presetLabel(need()[0])}</dt>
                <dd class="text-text font-ui-mono">{need()[1]}</dd>
              </div>
            )}
          </For>
        </dl>
      </Show>
      <Show when={notes().length > 0}>
        <ul
          // oxlint-disable-next-line jsx-a11y/no-redundant-roles
          role="list"
          aria-label="Notes"
          class={["flex flex-col gap-2", { "border-border/60 border-t pt-3": needs().length > 0 }]}
        >
          <For each={notes()}>
            {(guest) => (
              <li class="wrap-anywhere">
                <span dir="auto" class="text-text block text-left">
                  {guest.firstName} {guest.lastName}
                </span>
                <span dir="auto" class="block text-left whitespace-pre-line">
                  {guest.dietary.trim()}
                </span>
              </li>
            )}
          </For>
        </ul>
      </Show>
      <Show when={leftOut() > 0}>
        <Notice tone="warn" size="inline">
          {leftOut() === 1 ? "One guest's needs are" : `${leftOut()} guests' needs are`} not listed:
          there is no consent on record to share them, or the guest is no longer invited. Ask them
          before you tell the caterer.
        </Notice>
      </Show>
    </div>
  );
}

/**
 * What the caterer has to know of those who are coming: how many have each
 * need, and every note in the guest's own words. It holds the guests
 * `catering.csv` prints a need for, and says how many others' it leaves out: a
 * need missing without a word is a guest with nothing to eat.
 */
export function ForTheCaterer(props: { event: RsvpEvent }) {
  const list = catererList(() => props.event);
  return <CatererList list={list} about={list.about()} />;
}

const CATERER = "For the caterer";

interface GlanceProps {
  event: RsvpEvent;
  /** The guests are narrowed by a search or a reply. What is then printed is
   *  the list the host asked for, without the caterer's part. */
  filtered?: boolean;
}

/** What the column beside the guests holds while no reply is open. */
export function RsvpGlance(props: GlanceProps) {
  const list = catererList(() => props.event);
  return (
    <div class="@container/side flex flex-col gap-4">
      <ReplyCounts event={props.event} />
      <div class={{ "print:hidden": props.filtered === true }}>
        <SidePanel title={CATERER} sub={list.about()}>
          <CatererList list={list} />
        </SidePanel>
      </div>
    </div>
  );
}

const LINE = [...FIGURES, { label: "Invited", of: "invited" }] as const;

/** The same above the guests where there is no column: a line of counts, and
 *  the caterer's list folded to its name. */
export function RsvpGlanceLine(props: GlanceProps) {
  return (
    <div class="@container/side flex flex-col gap-4">
      <dl class="tight:hidden font-body text-text-muted text-ui-sm flex flex-wrap gap-x-4 gap-y-1">
        <For each={LINE}>
          {({ label, of }) => (
            <div class="flex items-center gap-1.5">
              <dt class={["tracking-ui-wider uppercase", { "text-gold-ink": of === "attending" }]}>
                {label}
              </dt>
              <dd class="text-text font-ui-mono">{props.event[of]}</dd>
            </div>
          )}
        </For>
      </dl>
      <div class={{ "print:hidden": props.filtered === true }}>
        <Disclosure summary={CATERER}>
          <ForTheCaterer event={props.event} />
        </Disclosure>
      </div>
    </div>
  );
}

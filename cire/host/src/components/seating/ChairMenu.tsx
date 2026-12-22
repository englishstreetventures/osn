import Button from "@cire/ui/button";
import { Dialog, DialogContent, DialogTitle } from "@shared/ui/ui/dialog";
import { Input } from "@shared/ui/ui/input";
import { Popover, PopoverContent } from "@shared/ui/ui/popover";
import type { JSX } from "@solidjs/web";
import { createEffect, createMemo, createSignal, For, Show } from "solid-js";

import { guestName, rsvpBadge, type SeatingChart, type SeatingGuest } from "../../lib/seating-api";
import { householdName } from "../../lib/seating-seats";
import { Ban } from "../icons";
import { type MarkTone, StatusDot } from "../StatusMark";
import {
  highlightRow,
  MENU_GROUP,
  MENU_ROW,
  MENU_RULE,
  MENU_TOUCH_ROW,
  moveBetweenRows,
} from "./menu-rows";

/** The chair a menu is open on, and the element it points at. */
export interface ChairMenuAt {
  tableId: string;
  seat: number;
  anchor: Element;
}

const TONE = {
  "Invite withdrawn": "no",
  Declined: "no",
  Maybe: "maybe",
  "No reply": "none",
} as const satisfies Record<NonNullable<ReturnType<typeof rsvpBadge>>, MarkTone>;

const toneOf = (guest: SeatingGuest): MarkTone => {
  const badge = rsvpBadge(guest);
  return badge ? TONE[badge] : "yes";
};

const replyOf = (guest: SeatingGuest) => rsvpBadge(guest) ?? "Attending";

/**
 * A chair's menu on the floor (DESIGN.md §Seat guests, Chair menu): for a
 * taken chair, who sits there (their reply, household, table and seat), then
 * Move, Replace with…, Take off seat and, after a rule, Close; for an empty
 * chair, a guest picker of Not seated. Replace with… asks before the holder
 * goes back to Not seated, as a drop on a held chair does.
 *
 * `@shared/ui`'s accent `Popover` beside the chair on a device that can
 * arrange; the bottom sheet (`Dialog presentation="bottom"`) on a touch
 * phone and wherever the floor's frame is narrower than 480px, with
 * `@shared/ui`'s 44px touch rows.
 */
export default function ChairMenu(props: {
  at: ChairMenuAt | null;
  chart: SeatingChart;
  /** A touch phone, or a floor frame under 480px: the menu is a bottom sheet. */
  sheet: boolean;
  /** A guest asked to take this chair from its holder, awaiting the answer. */
  asking: string | null;
  onClose: () => void;
  onMove: (guestId: string) => void;
  onTakeOff: (guestId: string) => void;
  onSeat: (guestId: string) => void;
  onReplace: (guestId: string) => void;
  onAnswer: (yes: boolean) => void;
}): JSX.Element {
  const [view, setView] = createSignal<"actions" | "pick">("actions");
  const [find, setFind] = createSignal("");
  let panel: HTMLDivElement | undefined;

  createEffect(
    () => (props.at ? `${props.at.tableId}:${props.at.seat}` : null),
    () => {
      setView("actions");
      setFind("");
    },
  );

  const table = createMemo(() => props.chart.tables.find((t) => t.id === props.at?.tableId));
  const holder = createMemo(() => {
    const at = props.at;
    if (!at) return null;
    return props.chart.guests.find((g) => g.tableId === at.tableId && g.seat === at.seat) ?? null;
  });
  const where = () => `${table()?.name ?? "Table"}, seat ${(props.at?.seat ?? 0) + 1}`;
  const household = (guest: SeatingGuest) =>
    guest.householdId ? householdName(props.chart, guest.householdId) || null : null;
  const asked = () =>
    props.asking ? (props.chart.guests.find((g) => g.id === props.asking) ?? null) : null;

  const unseated = createMemo(() => {
    const words = find().trim().toLowerCase();
    return props.chart.guests.filter(
      (g) =>
        g.tableId === null &&
        !g.withdrawn &&
        (words === "" || guestName(g).toLowerCase().includes(words)),
    );
  });

  const label = () => {
    const guest = holder();
    if (asked() && guest) return `Replace ${guestName(guest)}?`;
    return guest ? `${where()}, ${guestName(guest)}` : `${where()}, empty`;
  };

  const row = () => (props.sheet ? MENU_TOUCH_ROW : MENU_ROW);
  const title = () => (props.sheet ? "text-ui-md" : "text-ui-base");

  const Who = (who: { guest: SeatingGuest }) => (
    <div class="flex flex-col gap-0.5 px-3 pt-2 pb-1">
      <p class={`font-body text-text flex items-center gap-2 font-semibold ${title()}`}>
        <StatusDot tone={toneOf(who.guest)} glyph={who.guest.withdrawn ? Ban : undefined} />
        <span class="min-w-0 truncate">{guestName(who.guest)}</span>
      </p>
      <p class="font-body text-text-muted text-ui-xs wrap-break-word">
        {[replyOf(who.guest), household(who.guest)].filter(Boolean).join(" · ")}
      </p>
      <p class="font-body text-text-muted text-ui-xs wrap-break-word">{where()}</p>
    </div>
  );

  const Picker = (picker: { replacing: SeatingGuest | null }) => (
    <>
      <div class="flex flex-col gap-0.5 px-3 pt-2 pb-1">
        <p class={`font-body text-text font-semibold wrap-break-word ${title()}`}>
          {picker.replacing ? `Replace ${guestName(picker.replacing)}` : where()}
        </p>
        <p class="font-body text-text-muted text-ui-xs wrap-break-word">
          {picker.replacing ? where() : "Empty chair"}
        </p>
      </div>
      <div class="px-1.5 pt-1 pb-1">
        <Input
          size="form-compact"
          aria-label="Find a guest"
          placeholder="Find a guest"
          value={find()}
          onInput={(e) => setFind(e.currentTarget.value)}
          class="w-full"
          autofocus
        />
      </div>
      <fieldset class="m-0 flex min-w-0 flex-col border-0 p-0">
        <legend class={MENU_GROUP}>Not seated</legend>
        <div class="flex max-h-64 flex-col overflow-y-auto">
          <For
            each={unseated()}
            fallback={
              <p class="font-body text-text-muted text-ui-sm px-3 py-2">
                {find().trim() ? "Nobody by that name is waiting." : "Everyone is seated."}
              </p>
            }
          >
            {(guest) => (
              <button
                type="button"
                class={row()}
                data-menu-row
                {...highlightRow}
                onClick={() =>
                  picker.replacing ? props.onReplace(guest.id) : props.onSeat(guest.id)
                }
              >
                <span class="min-w-0 flex-1 truncate">{guestName(guest)}</span>
                <Show when={rsvpBadge(guest)}>
                  {(word) => (
                    <span class={props.sheet ? "text-ui-xs" : "text-text-muted text-ui-xs"}>
                      {word()}
                    </span>
                  )}
                </Show>
              </button>
            )}
          </For>
        </div>
      </fieldset>
    </>
  );

  const Confirm = (confirm: { guest: SeatingGuest; holder: SeatingGuest }) => (
    <div class="flex flex-col gap-2 px-3 pt-2 pb-1.5" data-replace-confirm>
      <p class={`font-body text-text font-semibold wrap-break-word ${title()}`}>
        {`Replace ${guestName(confirm.holder)}?`}
      </p>
      <p class="font-body text-text-muted text-ui-sm leading-ui-normal wrap-break-word">
        {`${guestName(confirm.guest)} takes ${where()}. ${confirm.holder.firstName} goes back to Not seated.`}
      </p>
      <div class="flex flex-wrap gap-2 pt-1">
        <Button variant="primary" size="sm" autofocus onClick={() => props.onAnswer(true)}>
          Replace
        </Button>
        <Button variant="quiet" size="sm" onClick={() => props.onAnswer(false)}>
          Cancel
        </Button>
      </div>
    </div>
  );

  const body = () => (
    <div
      ref={panel}
      class="flex flex-col"
      data-chair-menu
      onKeyDown={(event) => {
        if (event.target instanceof HTMLInputElement && event.key !== "ArrowDown") return;
        moveBetweenRows(panel, event);
      }}
    >
      <Show
        when={asked() && holder() ? { guest: asked()!, holder: holder()! } : null}
        fallback={
          <Show when={holder()} fallback={<Picker replacing={null} />}>
            {(guest) => (
              <Show when={view() === "actions"} fallback={<Picker replacing={guest()} />}>
                <Who guest={guest()} />
                <div class={MENU_RULE} />
                <button
                  type="button"
                  class={row()}
                  data-menu-row
                  autofocus
                  {...highlightRow}
                  onClick={() => props.onMove(guest().id)}
                >
                  Move
                </button>
                <button
                  type="button"
                  class={row()}
                  data-menu-row
                  {...highlightRow}
                  onClick={() => setView("pick")}
                >
                  Replace with…
                </button>
                <button
                  type="button"
                  class={row()}
                  data-menu-row
                  {...highlightRow}
                  onClick={() => props.onTakeOff(guest().id)}
                >
                  Take off seat
                </button>
                <div class={MENU_RULE} />
                <button
                  type="button"
                  class={row()}
                  data-menu-row
                  {...highlightRow}
                  onClick={() => props.onClose()}
                >
                  Close
                </button>
              </Show>
            )}
          </Show>
        }
      >
        {(pair) => <Confirm guest={pair().guest} holder={pair().holder} />}
      </Show>
    </div>
  );

  const close = () => {
    if (props.asking) props.onAnswer(false);
    props.onClose();
  };

  return (
    <Show
      when={props.sheet}
      fallback={
        <Popover
          open={props.at !== null}
          onOpenChange={(open, details) => {
            if (open) return;
            const target = details.event?.target;
            if (target instanceof Node && props.at?.anchor.contains(target)) return;
            close();
          }}
        >
          <PopoverContent
            variant="accent"
            padding="tight"
            motion="menu-pop"
            side="right"
            align="start"
            sideOffset={8}
            anchor={{
              getBoundingClientRect: () =>
                props.at?.anchor.getBoundingClientRect() ?? new DOMRect(),
            }}
            initialFocus="auto"
            focusRing={false}
            finalFocus={() => {
              const el = props.at?.anchor;
              return el instanceof HTMLElement || el instanceof SVGElement
                ? (el as HTMLElement)
                : undefined;
            }}
            aria-label={label()}
            class="flex w-60 flex-col"
          >
            {body()}
          </PopoverContent>
        </Popover>
      }
    >
      <Dialog
        open={props.at !== null}
        onOpenChange={(open) => {
          if (!open) close();
        }}
      >
        <DialogContent presentation="bottom">
          <DialogTitle class="sr-only">{label()}</DialogTitle>
          {body()}
        </DialogContent>
      </Dialog>
    </Show>
  );
}

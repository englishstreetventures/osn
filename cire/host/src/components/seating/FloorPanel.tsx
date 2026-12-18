import { cardClass } from "@cire/ui/card";
import { Chip } from "@shared/ui/ui/chip";
import type { JSX } from "@solidjs/web";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import {
  guestName,
  RSVP_BADGE_TONE,
  rsvpBadge,
  type SeatingGuest,
  type SeatingTable,
} from "../../lib/seating-api";
import { chairsOf } from "../../lib/seating-floor";

/**
 * The selected table in words: every chair in seat order with the full name
 * of who sits there and their reply, then anyone at the table without a
 * chair. What the floor shows by colour and glyph, said here as text.
 */
export default function FloorPanel(props: {
  table: SeatingTable;
  guests: readonly SeatingGuest[];
}): JSX.Element {
  const heading = createUniqueId();
  const chairs = createMemo(() => chairsOf(props.table.capacity, props.guests));
  const unchaired = createMemo(() => {
    const held = new Set(chairs().filter((guest) => guest !== null));
    return props.guests.filter((guest) => !held.has(guest));
  });
  return (
    <section class={cardClass({ padding: "sm" })} aria-labelledby={heading} data-floor-panel>
      <div class="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 id={heading} class="font-body text-text text-ui-base font-semibold">
          {props.table.name}
        </h3>
        <p class="font-body text-text-muted text-ui-sm" data-numeric>
          {`${props.guests.length} of ${props.table.capacity} seated`}
        </p>
      </div>
      <ol class="flex flex-col gap-1">
        <For each={chairs()}>
          {(guest, index) => (
            <li class="bg-surface flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm px-2 py-1.5">
              <span class="font-body text-text-muted text-ui-xs w-12 shrink-0" data-numeric>
                {`Seat ${index() + 1}`}
              </span>{" "}
              <Show
                when={guest}
                fallback={
                  <span class="font-body text-text-muted text-ui-sm min-w-32 flex-1">
                    Empty chair
                  </span>
                }
              >
                {(sitting) => <GuestLine guest={sitting()} />}
              </Show>
            </li>
          )}
        </For>
      </ol>
      <Show when={unchaired().length > 0}>
        <div class="flex flex-col gap-1">
          <p class="font-body text-text-muted text-ui-xs">At the table, no chair yet</p>
          <ul class="flex flex-col gap-1">
            <For each={unchaired()}>
              {(guest) => (
                <li class="bg-surface flex flex-wrap items-center gap-x-2 gap-y-1 rounded-sm px-2 py-1.5">
                  <GuestLine guest={guest} />
                </li>
              )}
            </For>
          </ul>
        </div>
      </Show>
    </section>
  );
}

function GuestLine(props: { guest: SeatingGuest }): JSX.Element {
  const badge = () => rsvpBadge(props.guest);
  return (
    <>
      <span class="font-body text-text text-ui-sm min-w-32 flex-1 truncate">
        {guestName(props.guest)}
      </span>
      <Show when={badge()}>
        {(word) => (
          <>
            {" "}
            <Chip variant="outline" tone={RSVP_BADGE_TONE[word()]} data-rsvp-badge>
              {word()}
            </Chip>
          </>
        )}
      </Show>
    </>
  );
}

import Button from "@cire/ui/button";
import { createMemo, createSignal, For, Show } from "solid-js";

import type { EventRow } from "../lib/events-store";
import { hasText } from "../lib/invite-emptiness";
import { SidePanel } from "./Bench";
import { UNNAMED_EVENT } from "./EventCard";

/** A field of the form that a guest would miss, by its `data-pick-field`. */
export type EventGap = "address" | "dressCodeDescription" | "photo" | "endAt";

const GAPS = [
  { at: "address", word: "Address", empty: (e) => !hasText(e.address) },
  {
    at: "dressCodeDescription",
    word: "Dress code",
    empty: (e) => !hasText(e.dressCodeDescription),
  },
  { at: "photo", word: "Photo", empty: (e) => e.imageUrl === null },
  { at: "endAt", word: "End time", empty: (e) => !hasText(e.endAt) },
] as const satisfies readonly { at: EventGap; word: string; empty: (e: EventRow) => boolean }[];

const SHOWN = 3;

/**
 * What the invite is still missing, event by event: a press opens the event's
 * form at that field. At rest beside the list, or above it where there is no
 * room, and there only the first three events until the rest are asked for, and
 * nothing at all once every detail is in.
 */
export default function EventsToFinish(props: {
  events: readonly EventRow[];
  /** The panel stands beside the list, with room for every event. */
  beside: boolean;
  onOpen: (event: EventRow, at: EventGap) => void;
}) {
  const unfinished = createMemo(() =>
    props.events.flatMap((event) => {
      const gaps = GAPS.filter((gap) => gap.empty(event));
      return gaps.length > 0 ? [{ id: event.id, event, gaps }] : [];
    }),
  );
  const [all, setAll] = createSignal(false);
  const shown = () => (props.beside || all() ? unfinished() : unfinished().slice(0, SHOWN));
  const held = () => unfinished().length - shown().length;
  let list!: HTMLUListElement;
  const showAll = () => {
    const at = shown().length;
    setAll(true);
    queueMicrotask(() =>
      list.children[at]?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true }),
    );
  };
  return (
    <Show when={props.beside || unfinished().length > 0}>
      <SidePanel
        title={unfinished().length > 0 ? "Still to fill in" : "Every detail is in"}
        sub={
          unfinished().length > 0
            ? "Guests see these on your invite"
            : "Nothing left to add to your events"
        }
      >
        <Show when={unfinished().length > 0}>
          <ul ref={(el) => (list = el)}>
            <For each={shown()} keyed={(row) => row.id}>
              {(row) => {
                const name = () => row().event.name.trim() || UNNAMED_EVENT;
                return (
                  <li class="border-border/60 flex flex-col gap-2 border-t py-3 first:border-t-0 first:pt-0 last:pb-0">
                    <span
                      dir="auto"
                      class="text-text text-ui-base leading-ui-snug text-left wrap-anywhere"
                    >
                      {name()}
                    </span>
                    <span class="flex flex-wrap gap-2">
                      <For each={row().gaps}>
                        {(gap) => (
                          <Button
                            variant="dashed"
                            size="sm"
                            type="button"
                            aria-label={`Add ${gap.word.toLowerCase()} for ${name()}`}
                            onClick={() => props.onOpen(row().event, gap.at)}
                          >
                            {gap.word}
                          </Button>
                        )}
                      </For>
                    </span>
                  </li>
                );
              }}
            </For>
          </ul>
          <Show when={held() > 0}>
            <Button variant="link" type="button" class="min-h-6 self-start" onClick={showAll}>
              Show {held()} more
            </Button>
          </Show>
        </Show>
      </SidePanel>
    </Show>
  );
}

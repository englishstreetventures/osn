import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { Badge } from "@shared/ui/ui/badge";
import { Card } from "@shared/ui/ui/card";
import { createSignal, For, onSettled, Show } from "solid-js";

import { formatPrice } from "../lib/formatPrice";
import { timeLabel } from "../lib/local-time";
import type { VenueEvent } from "../lib/venues";

interface Props {
  events: VenueEvent[];
  heading?: string;
}

function formatCardDate(iso: string): string {
  return timeLabel(isoToEpochMilliseconds(iso), {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

/**
 * Horizontal carousel of upcoming events at the venue.
 *
 * Implementation notes:
 * - Native CSS scroll-snap drives the snap behaviour; no JS for momentum
 *   or touch handling.
 * - The prev/next chevrons scroll by the visible width using
 *   `scrollBy({ left: ±el.clientWidth, behavior: "smooth" })` — the
 *   minimum JS needed to make the buttons functional. The buttons hide
 *   when there are too few cards to scroll.
 * - Buttons are rendered for pointer users; keyboard + touch users
 *   reach the same content via tab + native scroll.
 */
export function VenueEventCarousel(props: Props) {
  let scrollerEl: HTMLDivElement | undefined;
  const [needsScroll, setNeedsScroll] = createSignal(false);

  const recomputeNeedsScroll = () => {
    if (!scrollerEl) return;
    setNeedsScroll(scrollerEl.scrollWidth > scrollerEl.clientWidth + 1);
  };

  onSettled(() => {
    recomputeNeedsScroll();
    if (typeof ResizeObserver === "undefined" || !scrollerEl) return;
    const ro = new ResizeObserver(recomputeNeedsScroll);
    ro.observe(scrollerEl);
    return () => ro.disconnect();
  });

  const scrollByPage = (dir: 1 | -1) => {
    if (!scrollerEl) return;
    scrollerEl.scrollBy({ left: dir * scrollerEl.clientWidth, behavior: "smooth" });
  };

  return (
    <section class="flex flex-col gap-3">
      <Show when={props.heading}>
        {(h) => (
          <div class="flex items-center justify-between">
            <h2 class="text-xl">{h()}</h2>
            <Show when={needsScroll()}>
              <div class="flex gap-1.5">
                <PageButton direction="left" onPage={() => scrollByPage(-1)} />
                <PageButton direction="right" onPage={() => scrollByPage(1)} />
              </div>
            </Show>
          </div>
        )}
      </Show>
      <div
        ref={scrollerEl}
        class="venue-carousel flex snap-x snap-mandatory gap-3 overflow-x-auto pb-2"
      >
        <For
          each={props.events}
          fallback={
            <p class="text-muted-foreground py-8 text-sm">No upcoming events programmed yet.</p>
          }
        >
          {(event) => (
            <a href={`/events/${event.id}`} class="block w-64 shrink-0 snap-start hover:opacity-95">
              <Card class="overflow-hidden">
                <Show when={event.imageUrl}>
                  <img class="h-32 w-full object-cover" src={event.imageUrl!} alt={event.title} />
                </Show>
                <div class="p-3">
                  <div class="mb-1 flex items-center gap-2">
                    <Show when={event.category}>
                      <Badge variant="secondary" treatment="eyebrow">
                        {event.category}
                      </Badge>
                    </Show>
                    <Badge variant="outline">
                      {formatPrice(event.priceAmount, event.priceCurrency)}
                    </Badge>
                  </div>
                  <p class="line-clamp-2 text-sm font-semibold">{event.title}</p>
                  <p class="text-muted-foreground text-ui-xs mt-1 font-mono tracking-wide">
                    {formatCardDate(event.startTime)}
                  </p>
                </div>
              </Card>
            </a>
          )}
        </For>
      </div>
    </section>
  );
}

function Chevron(props: { direction: "left" | "right" }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={props.direction === "left" ? "M15 18l-6-6 6-6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

function PageButton(props: { direction: "left" | "right"; onPage: () => void }) {
  return (
    <button
      type="button"
      aria-label={`Scroll programme ${props.direction}`}
      onClick={() => props.onPage()}
      class="border-border/60 hover:bg-accent inline-flex h-8 w-8 items-center justify-center rounded-full border"
    >
      <Chevron direction={props.direction} />
    </button>
  );
}

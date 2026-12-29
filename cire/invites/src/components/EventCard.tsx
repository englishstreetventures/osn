import { createEffect, createSignal, onCleanup, Show } from "solid-js";

import { BackgroundProbe } from "./BackgroundProbe";
import { cropAspectRatio, cropBackgroundStyle } from "./image-crop";
import { buildSrcSet, variantSrc } from "./invite-images";

const EVENT_DEFAULT_ASPECT = 4 / 3;
import Button from "@cire/ui/button";
import { Chip } from "@shared/ui/ui/chip";

import { motionScale } from "../lib/motion-scale";
import { formatEventDay, venueLine, venueName } from "./event-details";
import { TOTAL_DURATION_MS } from "./rsvp-responded";
import type { EventSummary } from "./types";

interface EventCardProps {
  event: EventSummary;
  /**
   * The API origin, prepended to the event's relative `imageUrl` path. Absent ⇒
   * the image is treated as unavailable (text-only card) — keeps no-origin
   * callers (unit tests) deterministic.
   */
  apiUrl?: string;
  /**
   * Alternating row rhythm on desktop. `norm` = text LEFT / image RIGHT; `alt` =
   * image LEFT / text RIGHT. Driven by the event's index in InvitePage
   * (even ⇒ norm, odd ⇒ alt). Ignored when the event has no image (single
   * text-only column at every breakpoint).
   */
  orientation?: "norm" | "alt";
  /**
   * The wedding's RSVP deadline has passed. A badge beside the event name says
   * so, and the answer button changes with what the household sent:
   *
   * - a reply on file (`replied`, `responded`, or a mark already up) keeps the
   *   button as "RSVP given", enabled, opening the sheet read-only — the guest
   *   can look back at their answer, and the sheet itself refuses an edit;
   * - no reply at all removes the button. There is nothing to answer and
   *   nothing to look at, and an inert button would only be one more thing to
   *   press. "Event details" stays.
   *
   * The button can unmount while it holds focus (the deadline passes on a live
   * timer), so focus moves to "Event details" rather than falling to `<body>`.
   */
  rsvpClosed?: boolean;
  /**
   * Id of the events-section deadline notice, pointed at by `aria-describedby`
   * on "RSVP given" once closed, so the button announces WHEN RSVPs shut. Optional
   * — the badge already says that they did.
   */
  rsvpClosedNoticeId?: string;
  /**
   * True once ANY invited member of this household has a reply on file for
   * this event (`hasAnyHouseholdReply`). Weaker than `responded`, which needs
   * every member: after the deadline it is enough to keep the button, as
   * "RSVP given" on plain gold, with no fill or tick — those still mean
   * everyone answered. Before the deadline it changes nothing, since the rest
   * of the household can still answer.
   */
  replied?: boolean;
  /**
   * True once this household's RSVP for this event is on file — driven by
   * data (`hasHouseholdResponded` in `rsvp-responded.ts`), not by anything
   * that happened this session. Renders Respond permanently filled with
   * `bloom` and ticked, no animation: a guest who reopens the invite
   * tomorrow should see the same mark a guest who just submitted settles
   * into, without watching either draw.
   */
  responded?: boolean;
  /**
   * True while THIS event's sheet is open over this card, on either of its
   * panels — the details or the RSVP form.
   *
   * The one thing standing between `responded` and the fill. The real submit
   * path records the reply — flipping `responded` — one dwell (`savedDwellMs`)
   * before the sheet closes, so a fill that tracked `responded` alone would
   * sweep in behind the sheet and be over by the time the guest could see the
   * button. Holding the sync until the sheet is gone is what keeps the sweep
   * watchable, and it covers the guest who dismisses the sheet early (Escape,
   * backdrop) just as well as the one who watches the confirmation play.
   *
   * Optional: a caller that never opens a sheet (unit tests) simply never
   * covers the button.
   */
  covered?: boolean;
  /**
   * Pulses true for exactly one render the instant THIS event's reply is
   * confirmed (see `RsvpPanel`'s `onConfirmed`) — the transition from false
   * to true is what plays the sweep-in and the tick draw documented in
   * `rsvp-responded.ts`. An event that starts `true` on mount (it cannot, in
   * practice — the parent only ever flips this from a live confirmation —
   * but the guard exists regardless) plays no animation, matching `responded`
   * above: only a fresh transition celebrates.
   *
   * This is a cue to ANIMATE, never the source of the mark itself. A save that
   * lands without one (an early-dismissed sheet) still ends up marked, via
   * `responded`; a preview that will never have a `responded` still ends up
   * marked, via this. Neither can end up unmarked.
   */
  justResponded?: boolean;
  /**
   * Fired once the tick has finished drawing, so the parent can reset
   * `justResponded` back to false and be ready to animate the NEXT
   * confirmation for this event (an edited, re-submitted reply) rather than
   * only ever the first one. The fill and tick are already in their permanent
   * state by then and this does not disturb them.
   */
  onCelebrated?: () => void;
  onRespond: (event: EventSummary) => void;
  onDetails: (event: EventSummary) => void;
}

export function EventCard(props: EventCardProps) {
  const [failedUrl, setFailedUrl] = createSignal<string | null>(null);
  const imageUrl = (): string | null => {
    const path = props.event.imageUrl;
    if (!path || !props.apiUrl) return null;
    const url = `${props.apiUrl}${path}`;
    return url === failedUrl() ? null : url;
  };
  const isAlt = () => props.orientation === "alt";

  const [confirmed, setConfirmed] = createSignal((props.responded ?? false) && !props.covered);
  const [drawing, setDrawing] = createSignal(false);

  createEffect(
    () => props.responded === true && !props.covered,
    (owed) => {
      if (owed) setConfirmed(true);
    },
  );

  let endTimer: ReturnType<typeof setTimeout> | undefined;
  onCleanup(() => {
    if (endTimer !== undefined) clearTimeout(endTimer);
  });

  function playCelebration() {
    if (endTimer !== undefined) clearTimeout(endTimer);
    setConfirmed(true);
    setDrawing(true);
    endTimer = setTimeout(() => {
      endTimer = undefined;
      setDrawing(false);
      props.onCelebrated?.();
    }, TOTAL_DURATION_MS * motionScale());
  }

  createEffect(
    () => props.justResponded,
    (justResponded, previously) => {
      if (justResponded && previously !== undefined && !previously) playCelebration();
    },
  );

  const answered = () => props.replied === true || props.responded === true || confirmed();
  const rsvpShown = () => !props.rsvpClosed || answered();
  const label = () => (confirmed() || (props.rsvpClosed && answered()) ? "RSVP given" : "Respond");

  let details: HTMLButtonElement | undefined;
  function rescueFocus() {
    if (rsvpShown() || !details) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body) details.focus();
  }
  createEffect(rsvpShown, (shown, wasShown) => {
    if (wasShown && !shown) rescueFocus();
  });
  createEffect(
    () => props.covered === true,
    (isCovered, wasCovered) => {
      if (wasCovered && !isCovered) rescueFocus();
    },
  );

  return (
    <article class="border-border bg-surface-raised rounded-ui-lg border px-6 py-7 max-[20rem]:px-4">
      <div
        class="grid items-center gap-6 data-[has-image=true]:md:grid-cols-2 data-[has-image=true]:md:gap-10"
        data-has-image={imageUrl() ? "true" : "false"}
        data-orientation={props.orientation ?? "norm"}
      >
        <div class={["min-w-0", { "md:order-2": isAlt(), "md:order-1": !isAlt() }]}>
          <div class="mb-2 flex flex-wrap items-baseline gap-x-3 gap-y-1">
            <h3 class="font-display text-text text-2xl font-normal">{props.event.name}</h3>
            <Show when={props.rsvpClosed}>
              <Chip variant="outline">RSVPs closed</Chip>
            </Show>
          </div>
          <p class="font-body text-gold-ink text-ui-base mb-1">{formatEventDay(props.event)}</p>
          <Show when={venueName(props.event) ?? venueLine(props.event)}>
            {(venue) => (
              <p class="font-body text-text-muted text-ui-base mb-3 wrap-anywhere">{venue()}</p>
            )}
          </Show>
          <p class="font-body text-text-muted text-ui-base leading-ui-normal mb-5 line-clamp-3 font-light wrap-anywhere whitespace-pre-line">
            {props.event.description}
          </p>
          <div class="flex flex-wrap gap-3">
            <Button
              variant="quiet"
              class="min-h-11 flex-1 sm:flex-none"
              ref={details}
              onClick={() => props.onDetails(props.event)}
            >
              Event details
            </Button>
            <Show when={rsvpShown()}>
              <button
                class={[
                  "font-body text-ui-sm tracking-ui-normal bg-gold rounded-ui-control transition-ui-colors relative min-h-11 flex-1 overflow-clip border border-transparent px-5 py-3 font-medium underline-offset-4 duration-(--dur-base) ease-(--ease-out) hover:underline max-[20rem]:px-3 sm:flex-none sm:py-2.5",
                  { "text-bg": confirmed(), "text-on-gold": !confirmed() },
                ]}
                onClick={() => props.onRespond(props.event)}
                aria-describedby={props.rsvpClosed ? props.rsvpClosedNoticeId : undefined}
                data-rsvp-confirmed={confirmed() ? "true" : undefined}
              >
                <span
                  aria-hidden="true"
                  class={[
                    "bg-bloom absolute inset-0 origin-left transition-transform duration-[calc(500ms*var(--motion-scale))] ease-out",
                    { "scale-x-100": confirmed(), "scale-x-0": !confirmed() },
                  ]}
                />
                <span class="relative flex items-center justify-center gap-2">
                  {label()}
                  <Show when={confirmed()}>
                    <svg
                      aria-hidden="true"
                      viewBox="0 0 24 24"
                      class="text-bg h-4 w-4 shrink-0"
                      fill="none"
                      stroke="currentColor"
                      stroke-width="2.5"
                      stroke-linecap="round"
                      stroke-linejoin="round"
                    >
                      <Show when={drawing()} fallback={<path d="M5 13l4 4L19 7" />}>
                        <path d="M5 13l4 4L19 7" stroke-dasharray="20" class="animate-tick-draw" />
                      </Show>
                    </svg>
                  </Show>
                </span>
              </button>
            </Show>
          </div>
        </div>

        <Show when={imageUrl()}>
          {(url) => {
            const cropStyle = () =>
              cropBackgroundStyle(variantSrc(url(), "card"), props.event.imageCrop);
            return (
              <Show
                when={cropStyle()}
                fallback={
                  <img
                    src={url()}
                    srcset={buildSrcSet(url(), ["thumb", "card"])}
                    sizes="(min-width: 48rem) 480px, 100vw"
                    alt={`${props.event.name} event`}
                    loading="lazy"
                    class={[
                      "border-border rounded-ui-field max-h-80 w-full border object-cover",
                      { "md:order-1": isAlt(), "md:order-2": !isAlt() },
                    ]}
                    onError={() => setFailedUrl(url())}
                  />
                }
              >
                {(style) => (
                  <div
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<img>`: the crop is a background image's size and position, which an img element cannot draw.
                    role="img"
                    aria-label={`${props.event.name} event`}
                    class={[
                      "border-border rounded-ui-field relative max-h-80 w-full overflow-hidden border",
                      { "md:order-1": isAlt(), "md:order-2": !isAlt() },
                    ]}
                    style={{
                      ...style(),
                      "aspect-ratio": String(
                        cropAspectRatio(props.event.imageCrop, EVENT_DEFAULT_ASPECT),
                      ),
                    }}
                  >
                    <BackgroundProbe
                      src={variantSrc(url(), "card")}
                      onError={() => setFailedUrl(url())}
                    />
                  </div>
                )}
              </Show>
            );
          }}
        </Show>
      </div>
    </article>
  );
}

import Button, { buttonClass } from "@cire/ui/button";
import { cardBoxClass } from "@cire/ui/card";
import LateIn from "@cire/ui/late-in";
import Reveal from "@cire/ui/reveal";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import { Notice } from "@shared/ui/ui/notice";
import { For, Show } from "solid-js";

import { apiUrl } from "../lib/api";
import { dayInFull, eventHours } from "../lib/event-days";
import { dayOn } from "../lib/event-times";
import type { EventRow } from "../lib/events-store";
import { followInApp, type InAppLink } from "../lib/link-click";
import { cityWords } from "../lib/place-names";
import type { RsvpEvent } from "../lib/rsvps-store";
import { type PickState, PickedHere } from "./Bench";

/** What a card calls an event stored with no name. */
export const UNNAMED_EVENT = "Untitled event";

/** An event's replies: read, or on their way, or not to be had. An event the
 *  replies do not know has nobody invited, which is `null`. */
export type CardReplies = RsvpEvent | null | "waiting" | "unread";

/** The other pages an event is on, those the wedding's plan includes. */
export interface EventPlaces {
  replies?: (eventId: string) => InAppLink;
  runSheet?: InAppLink;
  seating?: InAppLink;
}

const REPLIES = [
  { key: "attending", words: "coming", fill: "bg-status-yes" },
  { key: "maybe", words: "maybe", fill: "bg-status-maybe" },
  { key: "declined", words: "can't come", fill: "bg-status-no" },
  { key: "noResponse", words: "no reply", fill: "bg-surface-sunk" },
] as const;

const hollow = (words: string) => words.replace(/\p{L}/gu, "o");

function ReplyBar(props: { of: RsvpEvent | null }) {
  const count = (key: (typeof REPLIES)[number]["key"]) => props.of?.[key] ?? 0;
  return (
    <div class="flex flex-col gap-1.5">
      <div
        aria-hidden="true"
        data-skeleton="block"
        class="border-border-strong rounded-ui-pill flex h-2 gap-px overflow-clip border"
      >
        <For each={REPLIES}>
          {(part) => (
            <Show when={props.of !== null && count(part.key) > 0}>
              <span
                data-part
                class={`${part.fill} min-w-0.5 forced-color-adjust-none`}
                style={{ width: `${(count(part.key) / props.of!.invited) * 100}%` }}
              />
            </Show>
          )}
        </For>
      </div>
      <p class="text-text-muted text-ui-sm flex flex-wrap gap-x-3">
        <For each={REPLIES}>
          {(part) => (
            <span class="inline-flex items-center gap-1.5">
              <span
                aria-hidden="true"
                data-skeleton="block"
                class={`${part.fill} border-border-strong size-2 shrink-0 rounded-full border forced-color-adjust-none`}
              />
              <span>
                <span class={{ "text-text font-medium": part.key === "attending" }}>
                  {props.of === null ? "00" : count(part.key)}
                </span>{" "}
                {props.of === null ? hollow(part.words) : part.words}
              </span>
            </span>
          )}
        </For>
      </p>
    </div>
  );
}

function PlaceLink(props: { to: InAppLink; word: string; event: string }) {
  return (
    <a
      href={props.to.href}
      aria-label={`${props.word} for ${props.event}`}
      class={`${buttonClass({ variant: "link" })} min-h-6`}
      onClick={(e) => followInApp(props.to)(e)}
    >
      {props.word}
    </a>
  );
}

const focusOf = ({ imageCrop }: EventRow): string | undefined =>
  imageCrop
    ? `${((imageCrop.x + imageCrop.w / 2) * 100).toFixed(1)}% ${((imageCrop.y + imageCrop.h / 2) * 100).toFixed(1)}%`
    : undefined;

/**
 * An event on the Events page: its photo, name, hours, places and replies. The
 * whole card is the press that opens it, through its name's button; the links
 * under the replies, and Add photo, stand above that press. What it opens stands
 * under it where there is no side column.
 */
export default function EventCard(props: {
  event: EventRow;
  pick: PickState;
  /** The photo over the words, and the day in them: a card in a grid that has no day headings. */
  tall?: boolean;
  replies: CardReplies;
  places: EventPlaces;
  /** Some of it, as stored, needs fixing: its form says what. */
  toFix?: boolean;
  /** Opens the form at the photo. Absent for someone who may not add one. */
  onAddPhoto?: () => void;
}) {
  const open = () => props.pick.id() === props.event.id;
  const name = () => props.event.name.trim() || UNNAMED_EVENT;
  const day = () => (props.tall ? dayOn(props.event.startAt) : null);
  const counted = () => (typeof props.replies === "object" ? props.replies : null);
  const uninvited = () =>
    typeof props.replies === "object" && (props.replies === null || props.replies.invited === 0);
  return (
    <li
      data-event={props.event.id}
      class={[
        cardBoxClass({ fill: "none" }),
        "transition-ui-colors min-w-0 scroll-mt-[calc(var(--chrome-h)+var(--bar-h,0px)+1rem)] scroll-mb-[calc(var(--foot-h)+1rem)] overflow-clip duration-(--dur-fast) [--open-mark-offset:-1px]",
        open()
          ? "bg-brand-wash open-mark"
          : "bg-surface/30 has-[[data-event-face]:hover]:bg-surface/60",
      ]}
    >
      <div
        data-event-face
        class={[
          "relative flex flex-col",
          { "h-full": props.tall, "@xl/list:flex-row": !props.tall },
        ]}
      >
        <Show
          when={props.event.imageUrl}
          fallback={
            <Show when={props.onAddPhoto}>
              <div
                class={[
                  "border-border/60 flex shrink-0 items-center justify-center border-b px-4",
                  props.tall ? "h-40" : "py-3 @xl/list:w-44 @xl/list:border-r @xl/list:border-b-0",
                ]}
              >
                <Button
                  variant="dashed"
                  size="sm"
                  type="button"
                  class="relative z-1"
                  aria-label={`Add a photo for ${name()}`}
                  onClick={() => props.onAddPhoto?.()}
                >
                  Add photo
                </Button>
              </div>
            </Show>
          }
        >
          {(url) => (
            <div
              class={[
                "relative w-full shrink-0",
                props.tall ? "h-40" : "h-32 @xl/list:h-auto @xl/list:w-44",
              ]}
            >
              <img
                src={apiUrl(url())}
                alt=""
                loading="lazy"
                decoding="async"
                style={{ "object-position": focusOf(props.event) }}
                class="absolute inset-0 size-full object-cover"
              />
            </div>
          )}
        </Show>
        <div class="flex min-w-0 flex-1 flex-col gap-3 p-4">
          <div class="flex flex-col gap-1">
            <button
              type="button"
              data-pick={props.event.id}
              aria-expanded={open() ? "true" : "false"}
              dir="auto"
              onClick={(e) => props.pick.toggle(props.event.id, e)}
              class="font-display text-text text-ui-xl leading-ui-tight focus-visible:after:outline-focus w-full cursor-pointer text-left font-light wrap-anywhere outline-none after:absolute after:inset-0 focus-visible:after:outline-2 focus-visible:after:-outline-offset-2"
            >
              {name()}
            </button>
            <p class="text-text text-ui-base leading-ui-snug wrap-anywhere">
              {day() === null ? "" : `${dayInFull(day()!)}, `}
              {eventHours(props.event)}
              <Show when={props.event.venueName}>
                {(venue) => (
                  <>
                    {" · "}
                    <bdi>{venue()}</bdi>
                  </>
                )}
              </Show>
            </p>
            <Show when={props.event.address || props.event.place}>
              <p
                dir="auto"
                class="text-text-muted text-ui-sm leading-ui-snug text-left wrap-anywhere"
              >
                {props.event.address}
                <Show when={props.event.place}>
                  {(place) => (
                    <>
                      {props.event.address ? " · " : ""}
                      <bdi>{cityWords(place())}</bdi>
                    </>
                  )}
                </Show>
              </p>
            </Show>
          </div>
          <Show when={props.toFix}>
            <Notice size="inline" tone="warn">
              Saved details need fixing — open it to see them.
            </Notice>
          </Show>
          <Show when={props.replies === "waiting"}>
            <div data-replies="waiting">
              <LateIn>
                <SkeletonOutline>
                  <ReplyBar of={null} />
                </SkeletonOutline>
              </LateIn>
            </div>
          </Show>
          <Show when={uninvited()}>
            <p class="text-text-muted text-ui-sm">Nobody invited yet</p>
          </Show>
          <Show when={!uninvited() && counted()}>
            {(of) => (
              <div data-replies="counted">
                <ReplyBar of={of()} />
              </div>
            )}
          </Show>
          <Show when={props.places.replies ?? props.places.runSheet ?? props.places.seating}>
            <div class="relative z-1 mt-auto -ml-px flex flex-wrap gap-x-4 gap-y-1 self-start">
              <Show when={props.places.replies}>
                {(to) => <PlaceLink to={to()(props.event.id)} word="Replies" event={name()} />}
              </Show>
              <Show when={props.places.runSheet}>
                {(to) => <PlaceLink to={to()} word="Run sheet" event={name()} />}
              </Show>
              <Show when={props.places.seating}>
                {(to) => <PlaceLink to={to()} word="Seating" event={name()} />}
              </Show>
            </div>
          </Show>
        </div>
      </div>
      <Reveal when={!props.pick.pane() && open()}>
        <div class="border-border/60 border-t p-4">
          <PickedHere pick={props.pick} />
        </div>
      </Reveal>
    </li>
  );
}

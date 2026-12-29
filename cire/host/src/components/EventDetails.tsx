import Eyebrow from "@cire/ui/eyebrow";
import { For, Show } from "solid-js";

import { eventWhen } from "../lib/event-days";
import {
  CHILDREN_POLICY_WORDS,
  clockLabel,
  guestOrder,
  PLUS_ONE_POLICY_WORDS,
} from "../lib/event-guest-details";
import { dayOn } from "../lib/event-times";
import type { EventRow } from "../lib/events-store";
import { hasGuestPolicy, hasRunOfShow, hasText } from "../lib/invite-emptiness";
import { cityWords } from "../lib/place-names";
import { describeTimeZone } from "../lib/timezones";
import { MapPin, Pin } from "./icons";
import { LINK_PILL_ROW, LinkPill } from "./LinkPill";

function Detail(props: { label: string; value: string | null | undefined }) {
  return (
    <Show when={hasText(props.value)}>
      <div>
        <Eyebrow as="dt" tone="muted">
          {props.label}
        </Eyebrow>
        <dd
          dir="auto"
          class="text-text text-ui-base leading-ui-snug text-left wrap-anywhere whitespace-pre-line"
        >
          {props.value}
        </dd>
      </div>
    </Show>
  );
}

/** An event's details to read: what someone who may not edit the events opens. */
export default function EventDetails(props: { event: EventRow }) {
  const runOfShow = () =>
    guestOrder(props.event.runOfShow ?? [], props.event.startAt, props.event.timezone)
      .map(
        (line) =>
          `${clockLabel(line.time)}  ${line.label}${line.afterMidnight ? " (after midnight)" : ""}`,
      )
      .join("\n");
  const policy = () =>
    [
      props.event.childrenPolicy ? CHILDREN_POLICY_WORDS[props.event.childrenPolicy] : null,
      props.event.plusOnePolicy ? PLUS_ONE_POLICY_WORDS[props.event.plusOnePolicy] : null,
      hasText(props.event.guestPolicyNote) ? props.event.guestPolicyNote : null,
    ]
      .filter((line) => line !== null)
      .join("\n");
  const palette = () => props.event.dressCodePalette ?? [];
  const city = () => (props.event.place ? cityWords(props.event.place) : null);
  const linked = () => props.event.mapsUrl !== null || props.event.pinterestUrl !== null;
  const bare = () =>
    ![
      props.event.venueName,
      props.event.address,
      city(),
      props.event.description,
      props.event.dressCodeDescription,
      props.event.gettingThere,
    ].some(hasText) &&
    palette().length === 0 &&
    !hasRunOfShow(props.event.runOfShow) &&
    !hasGuestPolicy(
      props.event.childrenPolicy,
      props.event.plusOnePolicy,
      props.event.guestPolicyNote,
    ) &&
    !linked();
  return (
    <div class="flex flex-col gap-4">
      <dl class="flex flex-col gap-3">
        <Detail label="When" value={eventWhen(props.event)} />
        <Detail
          label="Time zone"
          value={describeTimeZone(props.event.timezone, dayOn(props.event.startAt))}
        />
        <Detail label="Venue" value={props.event.venueName} />
        <Detail label="Address" value={props.event.address} />
        <Detail label="City" value={city()} />
        <Detail label="Dress code" value={props.event.dressCodeDescription} />
        <Show when={palette().length > 0}>
          <div>
            <Eyebrow as="dt" tone="muted">
              Dress code colours
            </Eyebrow>
            <dd>
              <ul class="flex flex-wrap gap-x-4 gap-y-1">
                <For each={palette()}>
                  {(swatch) => (
                    <li class="text-text text-ui-base leading-ui-snug flex min-w-0 items-center gap-2">
                      <span
                        aria-hidden="true"
                        class="border-border-strong rounded-hair size-3.5 shrink-0 border forced-color-adjust-none"
                        style={{ "background-color": swatch.color }}
                      />
                      <span class="min-w-0 wrap-anywhere">{swatch.name}</span>
                    </li>
                  )}
                </For>
              </ul>
            </dd>
          </div>
        </Show>
        <Detail label="Description" value={props.event.description} />
        <Detail label="Getting there" value={props.event.gettingThere} />
        <Show when={hasRunOfShow(props.event.runOfShow)}>
          <Detail label="Run of show" value={runOfShow()} />
        </Show>
        <Detail label="Guest policy" value={policy()} />
      </dl>
      <Show when={linked()}>
        <div class={LINK_PILL_ROW}>
          <Show when={props.event.mapsUrl}>
            {(href) => (
              <LinkPill href={href()} mark={MapPin} hint={`for ${props.event.name}`} label="Maps" />
            )}
          </Show>
          <Show when={props.event.pinterestUrl}>
            {(href) => (
              <LinkPill
                href={href()}
                mark={Pin}
                hint={`for ${props.event.name}`}
                label="Pinterest"
              />
            )}
          </Show>
        </div>
      </Show>
      <Show when={bare()}>
        <p class="text-text-muted text-ui-sm">
          No other details yet. The wedding's owners and editors add them.
        </p>
      </Show>
    </div>
  );
}

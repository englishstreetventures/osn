import { optionalLabel } from "@cire/ui/lib/optional-label";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";

import { splitIso } from "../lib/event-datetime";
import {
  isOnAnotherClock,
  type PickedCity,
  type PlaceAndClock,
  placePatch,
  putBackPatch,
} from "../lib/event-place";
import type { DraftEvent, EventPatch } from "../lib/guest-event-draft";
import { STOPS_CLEAR_OF_SAVE_BAR } from "../lib/save-bar";
import { haptic } from "../lib/touch-feedback";
import { isSameZone, zoneWordsOn } from "../lib/zone-words";
import CityField from "./CityField";

/** What an event's form asks of its city before it closes. */
export interface CityCheck {
  /** True when no text is left without a town. Otherwise the field says what
   *  to do and takes the focus, and the form stays open. */
  passes: () => boolean;
  refused: () => boolean;
  onUnmatched: (text: string | null) => void;
  ref: (box: HTMLElement) => void;
}

/** A {@link CityCheck} for one form: hand it to the form's `EventCityField`, and
 *  ask `passes` where the form is finished. */
export function createCityCheck(): CityCheck {
  const [left, setLeft] = createSignal<string | null>(null);
  const [refused, setRefused] = createSignal(false);
  let box: HTMLElement | undefined;
  return {
    passes: () => {
      if (left() === null) return true;
      haptic("reject");
      setRefused(true);
      box?.querySelector<HTMLElement>('[name="city"]')?.focus();
      return false;
    },
    refused,
    onUnmatched: (text) => {
      setLeft(text);
      setRefused(false);
    },
    ref: (el) => {
      box = el;
    },
  };
}

/**
 * The city of an event in its form. A town gives a new event its zone, and a
 * saved event keeps its own, so a line under the field says which clock the
 * event is on whenever a town moved it, or keeps another. The line is brought
 * into view while the field has focus, since a form's foot can stand over it.
 */
export default function EventCityField(props: {
  event: DraftEvent;
  onPatch: (patch: EventPatch) => void;
  check: CityCheck;
}) {
  const lineId = createUniqueId();
  let said!: HTMLDivElement;
  const [movedTo, setMovedTo] = createSignal<string | null>(null);
  const [townZone, setTownZone] = createSignal<string | null>(null);
  let zoneWhenTyped = "";
  let cleared: (PlaceAndClock & { townZone: string | null }) | null = null;

  const apply = (patch: EventPatch) => {
    if (patch.timezone !== undefined && !isSameZone(patch.timezone, props.event.timezone)) {
      setMovedTo(patch.timezone);
    }
    props.onPatch(patch);
  };

  const pick = (picked: PickedCity | null, settled: boolean) => {
    if (picked === null) {
      const { place, timezone, cityZone } = props.event;
      cleared = { place, timezone, cityZone, townZone: townZone() };
    }
    setTownZone(picked && picked.zone);
    const patch = placePatch(props.event, picked);
    const zoneChosenSince = settled && !isSameZone(props.event.timezone, zoneWhenTyped);
    apply(zoneChosenSince ? { place: patch.place } : patch);
  };

  const putBack = () => {
    if (cleared === null) return;
    setTownZone(cleared.townZone);
    apply(putBackPatch(props.event, cleared));
  };

  const keepsAnother = () => {
    const zone = townZone();
    const { id, timezone } = props.event;
    return (
      id !== null && zone !== null && timezone.trim() !== "" && isOnAnotherClock(props.event, zone)
    );
  };

  const line = () => {
    const { timezone, startAt } = props.event;
    const clock = () => zoneWordsOn(timezone, splitIso(startAt).date || null);
    const moved = movedTo();
    if (moved !== null && isSameZone(moved, timezone)) {
      return `This event is now in ${clock()}, set under Time zone.`;
    }
    return keepsAnother() ? `This event stays in ${clock()}. Change it under Time zone.` : null;
  };

  createEffect(line, (words) => {
    if (words === null || !said.parentElement?.contains(document.activeElement)) return;
    said.scrollIntoView({ block: "nearest" });
  });

  return (
    <div ref={props.check.ref}>
      <CityField
        label={optionalLabel("City")}
        value={props.event.place}
        onChange={pick}
        onPutBack={putBack}
        onUnmatched={(text) => {
          if (text !== null) zoneWhenTyped = props.event.timezone;
          props.check.onUnmatched(text);
        }}
        refused={props.check.refused()}
        describedBy={line() === null ? undefined : lineId}
      />
      <div ref={(el) => (said = el)} aria-live="polite" class={STOPS_CLEAR_OF_SAVE_BAR}>
        <Show when={line()}>
          {(words) => (
            <p id={lineId} class="font-body text-text-muted text-ui-xs leading-ui-snug mt-1.5">
              {words()}
            </p>
          )}
        </Show>
      </div>
    </div>
  );
}

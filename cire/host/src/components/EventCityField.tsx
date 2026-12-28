import { createSignal, createUniqueId, Show } from "solid-js";

import { splitIso } from "../lib/event-datetime";
import { type PickedCity, placePatch } from "../lib/event-place";
import type { DraftEvent, EventPatch } from "../lib/guest-event-draft";
import { optionalLabel } from "../lib/optional-label";
import { zoneWordsOn } from "../lib/timezones";
import { haptic } from "../lib/touch-feedback";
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
 * line under the field says when that moved its clock.
 */
export default function EventCityField(props: {
  event: DraftEvent;
  onPatch: (patch: EventPatch) => void;
  check: CityCheck;
}) {
  const lineId = createUniqueId();
  const [movedTo, setMovedTo] = createSignal<string | null>(null);
  const moved = () => (movedTo() === props.event.timezone ? movedTo() : null);

  const pick = (picked: PickedCity | null) => {
    const patch = placePatch(props.event, picked);
    if (patch.timezone !== undefined && patch.timezone !== props.event.timezone) {
      setMovedTo(patch.timezone);
    }
    props.onPatch(patch);
  };

  return (
    <div ref={props.check.ref}>
      <CityField
        label={optionalLabel("City")}
        value={props.event.place}
        onChange={pick}
        onUnmatched={props.check.onUnmatched}
        refused={props.check.refused()}
        describedBy={moved() === null ? undefined : lineId}
      />
      <div aria-live="polite">
        <Show when={moved()}>
          {(zone) => (
            <p id={lineId} class="font-body text-text-muted text-ui-xs leading-ui-snug mt-1.5">
              Start and end are now in{" "}
              {zoneWordsOn(zone(), splitIso(props.event.startAt).date || null)}.
            </p>
          )}
        </Show>
      </div>
    </div>
  );
}

import { cleanLine, formatEventDay, MAX_AREA_CHARS } from "@cire/dietary/enquiry-details";
import Button from "@cire/ui/button";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { For, Show } from "solid-js";

import type { EnquirySharing, OfferedEvent } from "../lib/enquiries-api";
import { type DetailsDraft, guestsProblem, keepsNames, nameableEvents } from "../lib/enquiry-draft";
import { optionalLabel } from "../lib/optional-label";

interface EnquireDetailsProps {
  sharing: EnquirySharing;
  draft: DetailsDraft;
  onChange: (next: Partial<DetailsDraft>) => void;
  /** The server read the area as a venue, a street address or a link. */
  areaRefused: boolean;
  areaRef: (el: HTMLInputElement) => void;
}

function dateLine(event: OfferedEvent): string {
  const day = formatEventDay(event.date);
  return event.canSendName || event.name === ""
    ? day
    : `${day}. Its name holds a place or a link, so only the date can go.`;
}

/**
 * The details a couple may send with an enquiry. Every one starts empty: the
 * guest number in Settings is offered as a button, never filled in.
 */
export default function EnquireDetails(props: EnquireDetailsProps) {
  const nameable = () => nameableEvents(props.sharing, props.draft.picked).length;

  const toggle = (id: string, on: boolean) => {
    const next = new Set(props.draft.picked);
    if (on) next.add(id);
    else next.delete(id);
    props.onChange(keepsNames(props.sharing, { ...props.draft, picked: next }));
  };

  return (
    <>
      <Field
        label={optionalLabel("Area")}
        hint="A suburb or town, not a street address."
        errors={
          props.areaRefused
            ? ["That reads as a venue, a street address or a link. Type a suburb or town only."]
            : []
        }
      >
        {(field) => (
          <Input
            size="form"
            {...field}
            ref={props.areaRef}
            maxlength={MAX_AREA_CHARS}
            autocomplete="off"
            value={props.draft.area}
            onInput={(e) => props.onChange({ area: e.currentTarget.value })}
            onBlur={() => props.onChange({ area: cleanLine(props.draft.area) })}
          />
        )}
      </Field>

      <div class="flex flex-col items-start gap-1.5">
        <Field
          class="w-full"
          label={optionalLabel("Guests")}
          hint="About how many you expect."
          errors={guestsProblem(props.draft) ? ["Type a whole number from 1 to 10,000."] : []}
        >
          {(field) => (
            <Input
              size="form"
              {...field}
              type="number"
              inputmode="numeric"
              min="1"
              max="10000"
              step="1"
              class="max-w-32"
              value={props.draft.guests}
              onInput={(e) => props.onChange({ guests: e.currentTarget.value })}
            />
          )}
        </Field>
        <Show when={props.sharing.guestCountEstimate}>
          {(estimate) => (
            <Button
              variant="link"
              type="button"
              onClick={() => props.onChange({ guests: String(estimate()) })}
            >
              Use {estimate().toLocaleString("en-AU")}, the number in Settings
            </Button>
          )}
        </Show>
      </div>

      <Fieldset legend={optionalLabel("Event dates")}>
        <Show
          when={props.sharing.events.length > 0}
          fallback={
            <p class="text-text-muted text-ui-xs">
              No event has a date yet, so there is no date to send.
            </p>
          }
        >
          <div class="flex flex-col gap-2">
            <For each={props.sharing.events}>
              {(event) => (
                <Checkbox
                  box="native"
                  size="sm"
                  checked={props.draft.picked.has(event.id)}
                  onChange={(on) => toggle(event.id, on)}
                  label={<span class="wrap-anywhere">{event.name || "An event with no name"}</span>}
                  description={dateLine(event)}
                />
              )}
            </For>
          </div>
        </Show>
      </Fieldset>

      <Show when={nameable() > 0}>
        <Checkbox
          box="native"
          size="sm"
          checked={props.draft.withNames}
          onChange={(withNames) => props.onChange({ withNames })}
          label={nameable() > 1 ? "Send the event names too" : "Send the event name too"}
          description="A name can show your faith or culture."
        />
      </Show>
    </>
  );
}

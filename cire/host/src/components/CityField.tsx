import type { City } from "@cire/places/cities";
import Combobox, { type ComboboxOption } from "@cire/ui/combobox";
import { Field } from "@shared/ui/ui/field";
import { Notice, NoticeAction } from "@shared/ui/ui/notice";
import type { JSX } from "@solidjs/web";
import { createMemo, createSignal, createUniqueId, Show } from "solid-js";

import { cityCalled, cityStatus, findCities, retryCities } from "../lib/city-search";
import type { PickedCity } from "../lib/event-place";
import { cityWords, type EventPlace, placeName } from "../lib/place-names";
import { zoneWords } from "../lib/zone-words";

const HINT = "The nearest town will do. City names from GeoNames.";
const TYPE_MORE = "Type the first letters of a town.";
const NONE = "No town of that name. Try the nearest one.";
const NOT_LOADED = "Could not load the list of towns.";
const UNKNOWN = "Choose the town from the list, or clear the field.";
const UNREAD = "Try again, or clear the field.";

type Row = readonly [country: string, region: string, name: string, zone: string];

const rowValue = ({ country, region, name, zone }: City): string =>
  JSON.stringify([country, region, name, zone] satisfies Row);

const placeValue = ({ city, country }: EventPlace): string =>
  rowValue({ country, region: "", name: city, zone: "" });

function readValue(value: string): PickedCity {
  const [country, , city, zone] = JSON.parse(value) as Row;
  return { city, country, zone };
}

const whole = ({ name, region, country }: City): string =>
  [name, region === name ? "" : region, placeName(country)].filter(Boolean).join(", ");

const held = new WeakMap<City, ComboboxOption>();

function optionOf(city: City, label: string): ComboboxOption {
  const before = held.get(city);
  if (before?.label === label) return before;
  const option = { value: rowValue(city), label };
  held.set(city, option);
  return option;
}

function options(cities: readonly City[]): ComboboxOption[] {
  const seen = new Map<string, number>();
  for (const city of cities) seen.set(whole(city), (seen.get(whole(city)) ?? 0) + 1);
  return cities.map((city) => {
    const words = whole(city);
    return optionOf(city, seen.get(words) === 1 ? words : `${words} (${zoneWords(city.zone)})`);
  });
}

function offered(typed: string): readonly ComboboxOption[] {
  const found = findCities(typed);
  return found.status === "ready" ? options(found.cities) : [];
}

function valueCalled(typed: string): string | null {
  const city = cityCalled(typed);
  return city && rowValue(city);
}

export interface CityFieldProps {
  label: JSX.Element;
  /** Where the event is, or null for nowhere yet. */
  value: EventPlace | null;
  /**
   * Told of the town chosen with its zone, and null when the field is cleared.
   * `settled` is true for text left in the field that turned out to name one
   * town, which can be after its file landed and the host had moved on.
   */
  onChange: (picked: PickedCity | null, settled: boolean) => void;
  /** Told when Escape brings back the city that clearing the field took away:
   *  put back whatever went with it. */
  onPutBack: () => void;
  /** Told of text in the field that no town was chosen for, and null once there is none. */
  onUnmatched?: (text: string | null) => void;
  /** Whether such text was sent, so the field says what to do about it. */
  refused?: boolean;
  /** The id of a line that says more about the choice, read out with the field. */
  describedBy?: string;
  disabled?: boolean;
}

/**
 * One town and its country, found by the town's first letters in a list this
 * site holds. A town is taken when its row is chosen, or when its whole name is
 * typed and no other town has it: a wrong town would move an event's clock.
 * Empty is an answer.
 */
export default function CityField(props: CityFieldProps) {
  const [left, setLeft] = createSignal<string | null>(null);
  const [chosen, setChosen] = createSignal<string | null>(null);
  const failedId = createUniqueId();

  const value = () => {
    if (props.value === null) return null;
    const row = chosen();
    const own = placeValue(props.value);
    if (row === null) return own;
    const { city, country } = readValue(row);
    return city === props.value.city && country === props.value.country ? row : own;
  };

  const status = createMemo(() => {
    const text = left();
    return text === null ? "short" : cityStatus(text);
  });
  const failed = () => status() === "failed";
  const empty = () => {
    if (failed()) return "";
    return status() === "ready" ? NONE : TYPE_MORE;
  };

  let box!: HTMLDivElement;
  const tryAgain = () => {
    const text = left();
    if (text === null) return;
    const input = box.querySelector("input")!;
    input.focus();
    input.click();
    retryCities(text);
  };

  return (
    <div ref={box} class="flex flex-col gap-1.5">
      <Field
        label={props.label}
        hint={HINT}
        errors={props.refused ? [failed() ? UNREAD : UNKNOWN] : undefined}
      >
        {(field) => (
          <Combobox
            {...field}
            aria-describedby={
              [field["aria-describedby"], failed() ? failedId : undefined, props.describedBy]
                .filter(Boolean)
                .join(" ") || undefined
            }
            name="city"
            placeholder="Type a town"
            value={value()}
            onChange={(next, how) => {
              setChosen(next);
              if (how === "put-back") props.onPutBack();
              else props.onChange(next === null ? null : readValue(next), how === "settled");
            }}
            onUnmatched={(text) => {
              setLeft(text);
              props.onUnmatched?.(text);
            }}
            search={offered}
            labelOf={(row) => cityWords(readValue(row))}
            meantBy={valueCalled}
            chosenOnly
            empty={empty()}
            disabled={props.disabled}
          />
        )}
      </Field>
      <Show when={failed()}>
        <Notice
          id={failedId}
          tone="danger"
          size="inline"
          alert
          action={<NoticeAction onClick={tryAgain}>Try again</NoticeAction>}
        >
          {NOT_LOADED}
        </Notice>
      </Show>
    </div>
  );
}

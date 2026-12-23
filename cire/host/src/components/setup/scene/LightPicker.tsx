import { Fieldset } from "@shared/ui/ui/field";
import { Select } from "@shared/ui/ui/select";
import { type Accessor, createUniqueId, For, onCleanup, Show } from "solid-js";

import { placeInSentence } from "../../../lib/place-words";
import { theme } from "../../../lib/preferences";
import { formatMonth } from "../../../lib/wedding-month";
import { seasonOf, yearOf } from "./calendar";
import { type MonthChoice, passedWords } from "./month-choice";
import { indexOf, MONTHS, timeToGo } from "./months";
import { lightsOf, lightVars } from "./seasons";

const POINTED_MS = 110;
const LEFT_MS = 60;
const TILE = "sc-mo font-body text-ui-sm leading-ui-snug";

/** What the tiles are given. */
export interface LightPickerProps {
  choice: MonthChoice;
  /** Where the couple are based, or null: whose seasons the tiles are lit by. */
  country: string | null;
  /** The month it is now. */
  now: Accessor<string>;
  /** Called with the month (0 to 11) the pointer rests on, and null as it leaves. */
  onPoint: (month: number | null) => void;
  /** What is wrong with the month, announced and tied to its controls. */
  error?: string;
}

/** The twelve months as twelve lights, for one year at a time, and "We haven’t
 *  decided". Arrow keys move through them, and the desk follows. */
export default function LightPicker(props: LightPickerProps) {
  const name = createUniqueId();
  const errorId = createUniqueId();
  const month = () => props.choice.value()?.slice(5, 7) ?? "";
  const isChosen = (value: string) =>
    month() === value && props.choice.value()!.slice(0, 4) === props.choice.year();
  const at = (value: string) => `${props.choice.year()}-${value}`;
  const wrong = () => ({
    "aria-invalid": props.error ? ("true" as const) : undefined,
    "aria-describedby": props.error ? errorId : undefined,
  });

  let dwell: ReturnType<typeof setTimeout> | undefined;
  let pointed: number | null = null;
  const rest = (over: number | null, ms: number) => {
    clearTimeout(dwell);
    dwell = setTimeout(() => props.onPoint(over), ms);
  };
  onCleanup(() => clearTimeout(dwell));
  const point = (event: PointerEvent, over: number | null) => {
    const moved = event.movementX !== 0 || event.movementY !== 0;
    if (event.pointerType !== "mouse" || !moved || over === pointed) return;
    pointed = over;
    rest(over, POINTED_MS);
  };
  const choose = (value: string | null) => {
    clearTimeout(dwell);
    pointed = null;
    props.onPoint(null);
    props.choice.choose(value);
  };

  const words = () => {
    if (props.error) return "";
    const value = props.choice.value();
    if (value === null) {
      const gone = props.choice.dropped();
      return gone ? passedWords(gone) : "That is fine. You can set the month later, in Settings.";
    }
    const left = timeToGo(value, props.now());
    if (left === null)
      return `${formatMonth(value)} has passed. You can keep it, or choose another.`;
    const season = props.country && seasonOf(props.country, indexOf(value));
    const start = season ? `${season} in ${placeInSentence(props.country!)}` : formatMonth(value);
    return `${start}, ${left.toLowerCase()}.`;
  };

  return (
    <div class="flex flex-col gap-3">
      <Fieldset legend="Wedding month">
        <div class="sc-mo-year">
          <Select
            size="form"
            aria-label="Year"
            {...wrong()}
            value={props.choice.year()}
            onChange={(event) => props.choice.setYear(event.currentTarget.value)}
          >
            <For each={props.choice.years()}>
              {(one) => (
                <option value={one} selected={one === props.choice.year()}>
                  {one}
                </option>
              )}
            </For>
          </Select>
        </div>
        <div
          class="sc-mo-grid"
          onPointerLeave={() => {
            pointed = null;
            rest(null, LEFT_MS);
          }}
        >
          <For each={MONTHS}>
            {(one, i) => {
              const gone = () => !props.choice.isOffered(at(one.value)) && !isChosen(one.value);
              return (
                <label
                  class={TILE}
                  data-chosen={isChosen(one.value) ? "" : undefined}
                  data-gone={gone() ? "" : undefined}
                  title={gone() ? `${formatMonth(at(one.value))} has passed` : undefined}
                  style={lightVars(lightsOf(yearOf(props.country))[i()]!, theme())}
                  onPointerMove={(event) =>
                    point(event, gone() || isChosen(one.value) ? null : i())
                  }
                >
                  <input
                    type="radio"
                    class="sr-only"
                    name={name}
                    value={one.value}
                    aria-label={gone() ? `${one.long}, has passed` : one.long}
                    {...wrong()}
                    disabled={gone()}
                    checked={isChosen(one.value)}
                    onChange={() => choose(at(one.value))}
                  />
                  <span aria-hidden="true">{one.short}</span>
                </label>
              );
            }}
          </For>
        </div>
        <label
          class={`${TILE} sc-mo-none`}
          data-chosen={props.choice.value() === null ? "" : undefined}
        >
          <input
            type="radio"
            class="sr-only"
            name={name}
            value=""
            checked={props.choice.value() === null}
            onChange={() => choose(null)}
          />
          <span>We haven’t decided</span>
        </label>
        <Show when={props.error}>
          {(message) => (
            <p id={errorId} role="alert" class="font-body text-ui-danger text-ui-sm">
              {message()}
            </p>
          )}
        </Show>
      </Fieldset>
      <p aria-live="polite" class="font-body text-text-muted text-ui-sm leading-ui-snug">
        {words()}
      </p>
    </div>
  );
}

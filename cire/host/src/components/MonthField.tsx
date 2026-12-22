import { Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import type { JSX } from "@solidjs/web";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import { formatMonth } from "../lib/wedding-month";

const NOT_DECIDED = "Not decided";
const YEARS_AHEAD = 10;

const MONTHS = Array.from({ length: 12 }, (_, i) => ({
  value: String(i + 1).padStart(2, "0"),
  name: new Intl.DateTimeFormat("en-AU", { month: "long" }).format(new Date(2000, i, 1)),
}));

const hintClass = "font-body text-text-muted text-ui-sm leading-ui-snug";

function nextYearWith(month: string): string {
  const now = new Date();
  const passed = Number(month) < now.getMonth() + 1;
  return String(now.getFullYear() + (passed ? 1 : 0));
}

interface MonthFieldProps {
  /** Names the pair, and the text a reader without the right to change it sees. */
  label: string;
  /** The month as `YYYY-MM`, or null for not decided. */
  value: string | null;
  onChange: (value: string | null) => void;
  readOnly?: boolean;
  disabled?: boolean;
  /** A note under the pair on how to choose, read out with the month. Not drawn
   *  when the field is read-only. */
  hint?: JSX.Element;
}

/**
 * A month and a year, for a day nobody has to know yet. "Not decided" is an
 * answer, so nothing here is ever an error: a month chosen with no year takes
 * the year it next comes round in, or the year last shown, and there is no year
 * to choose without a month.
 */
export default function MonthField(props: MonthFieldProps) {
  const hintId = createUniqueId();
  const labelId = createUniqueId();

  const month = () => props.value?.slice(5, 7) ?? "";
  const year = () => props.value?.slice(0, 4) ?? "";

  const lastYear = createMemo<string>((shown) => year() || (shown ?? ""));

  const thisYear = new Date().getFullYear();
  const years = createMemo<string[]>((offered) => {
    const known =
      offered ?? Array.from({ length: YEARS_AHEAD + 1 }, (_, i) => String(thisYear + i));
    return year() === "" || known.includes(year()) ? known : [...known, year()].toSorted();
  });

  const pickMonth = (picked: string) =>
    props.onChange(picked === "" ? null : `${lastYear() || nextYearWith(picked)}-${picked}`);
  const pickYear = (picked: string) => props.onChange(`${picked}-${month()}`);

  return (
    <Show
      when={!props.readOnly}
      fallback={
        <div class="flex flex-col gap-1.5">
          <span
            id={labelId}
            class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
          >
            {props.label}
          </span>
          <Input
            size="form"
            readonly
            aria-labelledby={labelId}
            value={props.value === null ? NOT_DECIDED : formatMonth(props.value)}
          />
        </div>
      }
    >
      <Fieldset legend={props.label}>
        <div class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2">
          <Select
            size="form"
            aria-label="Month"
            aria-describedby={props.hint ? hintId : undefined}
            value={month()}
            disabled={props.disabled}
            onChange={(e) => pickMonth(e.currentTarget.value)}
          >
            <option value="" selected={month() === ""}>
              {NOT_DECIDED}
            </option>
            <For each={MONTHS}>
              {(entry) => (
                <option value={entry.value} selected={entry.value === month()}>
                  {entry.name}
                </option>
              )}
            </For>
          </Select>
          <Select
            size="form"
            aria-label="Year"
            value={year()}
            disabled={props.disabled || month() === ""}
            onChange={(e) => pickYear(e.currentTarget.value)}
          >
            <Show when={year() === ""}>
              <option value="" selected>
                Year
              </option>
            </Show>
            <For each={years()}>
              {(entry) => (
                <option value={entry} selected={entry === year()}>
                  {entry}
                </option>
              )}
            </For>
          </Select>
        </div>
        <Show when={props.hint}>
          <span id={hintId} class={hintClass}>
            {props.hint}
          </span>
        </Show>
      </Fieldset>
    </Show>
  );
}

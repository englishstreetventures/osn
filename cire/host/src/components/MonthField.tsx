import { Field, Fieldset } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import type { JSX } from "@solidjs/web";
import { createMemo, createUniqueId, For, Show } from "solid-js";

import { countedDay } from "../lib/days";
import { formatMonth, thisMonth } from "../lib/wedding-month";

const NOT_DECIDED = "Not decided";
const YEARS_AHEAD = 10;

const monthName = new Intl.DateTimeFormat("en-AU", { month: "long", timeZone: "UTC" });

const MONTHS = Array.from({ length: 12 }, (_, i) => {
  const value = String(i + 1).padStart(2, "0");
  return { value, name: monthName.format(countedDay(`2000-${value}-01`)!) };
});

/** A field's hint on Settings › Profile, one step above `Field`'s own. */
export const hintClass = "font-body text-text-muted text-ui-sm leading-ui-snug";

function nextYearWith(month: string): string {
  const [thisYear, monthNow] = thisMonth().split("-").map(Number) as [number, number];
  return String(thisYear + (Number(month) < monthNow ? 1 : 0));
}

interface MonthFieldProps {
  /** Names the pair, and the text a reader without the right to change it sees. */
  label: string;
  /** The month as `YYYY-MM`, or null for not decided. */
  value: string | null;
  /** The month saved so far. It stays on offer after it has passed. */
  saved?: string | null;
  onChange: (value: string | null) => void;
  readOnly?: boolean;
  disabled?: boolean;
  /** A note under the pair on how to choose, read out with the month. Not drawn
   *  when the field is read-only. */
  hint?: JSX.Element;
  /** What is wrong with the pair, announced and tied to both controls. */
  errors?: readonly string[];
}

/**
 * A month and a year, for a day nobody has to know yet. "Not decided" is an
 * answer, so the field itself finds nothing wrong: a month chosen with no year
 * takes the year it next comes round in, or the year last shown, and there is no
 * year to choose without a month. A month that has passed is not on offer, but
 * for the saved one: choosing its year moves to the next month that is.
 */
export default function MonthField(props: MonthFieldProps) {
  const hintId = createUniqueId();
  const errorId = createUniqueId();
  const isWrong = () => (props.errors?.length ?? 0) > 0;
  const wrongId = () => (isWrong() ? errorId : undefined);
  const monthDescribedBy = () =>
    [wrongId(), props.hint ? hintId : undefined].filter(Boolean).join(" ") || undefined;

  const month = () => props.value?.slice(5, 7) ?? "";
  const year = () => props.value?.slice(0, 4) ?? "";

  const lastYear = createMemo<string>((shown) => year() || (shown ?? ""));

  const thisYear = Number(thisMonth().slice(0, 4));
  const years = createMemo<string[]>((offered) => {
    const known =
      offered ?? Array.from({ length: YEARS_AHEAD + 1 }, (_, i) => String(thisYear + i));
    return year() === "" || known.includes(year()) ? known : [...known, year()].toSorted();
  });

  const isOffered = (candidate: string) =>
    candidate >= thisMonth() || candidate === props.saved || candidate === props.value;
  const monthsOf = (of: string) =>
    of === "" ? MONTHS : MONTHS.filter((entry) => isOffered(`${of}-${entry.value}`));

  const offeredYears = () => years().filter((one) => monthsOf(one).length > 0);

  const pickMonth = (picked: string) => {
    if (picked === "") return props.onChange(null);
    const shown = `${lastYear()}-${picked}`;
    props.onChange(
      lastYear() !== "" && isOffered(shown) ? shown : `${nextYearWith(picked)}-${picked}`,
    );
  };
  const pickYear = (picked: string) => {
    const offered = monthsOf(picked).map((entry) => entry.value);
    const moved = offered.find((entry) => entry >= month()) ?? offered.at(-1)!;
    props.onChange(`${picked}-${moved}`);
  };

  return (
    <Show
      when={!props.readOnly}
      fallback={
        <Field label={props.label}>
          {(field) => (
            <Input
              size="form"
              readonly
              {...field}
              value={props.value === null ? NOT_DECIDED : formatMonth(props.value)}
            />
          )}
        </Field>
      }
    >
      <Fieldset legend={props.label}>
        <div class="grid grid-cols-[minmax(0,3fr)_minmax(0,2fr)] gap-2 @max-[20rem]/frame:grid-cols-1">
          <Select
            size="form"
            aria-label="Month"
            aria-describedby={monthDescribedBy()}
            aria-invalid={isWrong() ? "true" : undefined}
            value={month()}
            disabled={props.disabled}
            onChange={(e) => pickMonth(e.currentTarget.value)}
          >
            <option value="">{NOT_DECIDED}</option>
            <For each={monthsOf(year())}>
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
            aria-describedby={wrongId()}
            aria-invalid={isWrong() ? "true" : undefined}
            value={year()}
            disabled={props.disabled || month() === ""}
            onChange={(e) => pickYear(e.currentTarget.value)}
          >
            <Show when={year() === ""}>
              <option value="">Year</option>
            </Show>
            <For each={offeredYears()}>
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
        <Show when={isWrong()}>
          <div id={errorId} role="alert" class="flex flex-col gap-0.5">
            <For each={props.errors}>
              {(message) => <p class="font-body text-ui-danger text-ui-sm">{message}</p>}
            </For>
          </div>
        </Show>
      </Fieldset>
    </Show>
  );
}

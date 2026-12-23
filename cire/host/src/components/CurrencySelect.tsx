import { CURRENCY_CODES, currencyOf } from "@cire/places";
import type { FieldControlProps } from "@shared/ui/ui/field";
import { Select } from "@shared/ui/ui/select";
import { createMemo, For, Show } from "solid-js";

import { currencyLabel, currencyName } from "../lib/place-names";

const printable = new Set(Intl.supportedValuesOf("currency"));
const LISTED = CURRENCY_CODES.filter((code) => printable.has(code));

const byName = (a: string, b: string) => currencyName(a).localeCompare(currencyName(b), "en");

interface CurrencySelectProps {
  /** What `Field` gives its control. */
  field: FieldControlProps;
  value: string;
  onChange: (currency: string) => void;
  /** The currency saved so far. It is on offer whether or not the list has it. */
  saved: string;
  /** Where the couple are based, whose own currency leads the list. */
  country: string | null;
  disabled?: boolean;
}

/** One currency from the list, by name, with the couple's own at the top. */
export default function CurrencySelect(props: CurrencySelectProps) {
  const own = () => {
    const code = props.country === null ? null : currencyOf(props.country);
    return code !== null && printable.has(code) ? code : null;
  };
  const others = createMemo(() =>
    [...new Set([...LISTED, props.saved])].filter((code) => code !== own()).toSorted(byName),
  );
  const option = (code: string) => (
    <option value={code} selected={code === props.value}>
      {currencyLabel(code)}
    </option>
  );
  return (
    <Select
      size="form"
      class="min-w-0 grid-cols-1"
      {...props.field}
      name="currency"
      value={props.value}
      disabled={props.disabled}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    >
      <Show when={own()} keyed>
        {(code) => <optgroup label="Where you are based">{option(code)}</optgroup>}
      </Show>
      <optgroup label="All currencies">
        <For each={others()}>{option}</For>
      </optgroup>
    </Select>
  );
}

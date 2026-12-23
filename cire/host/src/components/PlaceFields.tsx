import { Field } from "@shared/ui/ui/field";
import { Show } from "solid-js";

import { currencyLabel, placeName } from "../lib/place-words";
import CountryField from "./CountryField";
import CurrencySelect from "./CurrencySelect";
import PlaceFieldsHeld, { CURRENCY_HINT } from "./PlaceFieldsHeld";

interface PlaceFieldsProps {
  country: string | null;
  onCountry: (country: string | null) => void;
  currency: string;
  onCurrency: (currency: string) => void;
  /** The currency saved so far, on offer whether or not the list has it. */
  savedCurrency: string;
  readOnly?: boolean;
  disabled?: boolean;
}

/** Settings' country and currency, each beside the other and neither changing
 *  the other. It brings the lists of both, so load it on its own. */
export default function PlaceFields(props: PlaceFieldsProps) {
  return (
    <Show
      when={!props.readOnly}
      fallback={
        <PlaceFieldsHeld
          country={props.country === null ? null : placeName(props.country)}
          currency={currencyLabel(props.currency)}
        />
      }
    >
      <CountryField value={props.country} onChange={props.onCountry} disabled={props.disabled} />
      <Field label="Currency" hint={CURRENCY_HINT}>
        {(field) => (
          <CurrencySelect
            field={field}
            value={props.currency}
            onChange={props.onCurrency}
            saved={props.savedCurrency}
            country={props.country}
            disabled={props.disabled}
          />
        )}
      </Field>
    </Show>
  );
}

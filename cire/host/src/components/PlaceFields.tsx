import { Field } from "@shared/ui/ui/field";

import CountryField, { type CountryFieldProps } from "./CountryField";
import CurrencySelect from "./CurrencySelect";
import { COUNTRY_HINT, COUNTRY_LABEL, CURRENCY_HINT } from "./PlaceFieldsHeld";

interface PlaceFieldsProps extends Pick<CountryFieldProps, "onUnmatched" | "refused" | "disabled"> {
  country: string | null;
  onCountry: (country: string | null) => void;
  currency: string;
  onCurrency: (currency: string) => void;
  /** The currency saved so far, on offer whether or not the list has it. */
  savedCurrency: string;
}

/** Settings' country and currency for an owner, each beside the other and
 *  neither changing the other. It brings the lists of both, so load it on its own. */
export default function PlaceFields(props: PlaceFieldsProps) {
  return (
    <>
      <CountryField
        label={COUNTRY_LABEL}
        hint={COUNTRY_HINT}
        value={props.country}
        onChange={props.onCountry}
        onUnmatched={props.onUnmatched}
        refused={props.refused}
        disabled={props.disabled}
      />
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
    </>
  );
}

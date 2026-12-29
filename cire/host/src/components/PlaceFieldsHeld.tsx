import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";

import { currencyLabel, placeName } from "../lib/place-names";

export const COUNTRY_LABEL = "Where you are based";

export const COUNTRY_HINT = "Changing this does not change your currency.";

export const CURRENCY_HINT =
  "Your main currency, which your budget and payments are counted in, even if some events happen in another country.";

interface PlaceFieldsHeldProps {
  /** An ISO 3166 code, or null for none. */
  country: string | null;
  /** An ISO 4217 code. */
  currency: string;
  /** The line under the currency. Without it, the line says what the currency is for. */
  note?: string;
  /** Whether they cannot change these two, so the country says nothing of changing it. */
  isReadOnly?: boolean;
}

/** Settings' country and currency as text: for a co-host, who cannot change
 *  them, and in the same boxes while the lists to change them by are read. */
export default function PlaceFieldsHeld(props: PlaceFieldsHeldProps) {
  return (
    <>
      <Field label={COUNTRY_LABEL} hint={props.isReadOnly ? undefined : COUNTRY_HINT}>
        {(field) => (
          <Input
            size="form"
            readonly
            {...field}
            value={props.country === null ? "Not chosen" : placeName(props.country)}
          />
        )}
      </Field>
      <Field label="Currency" hint={props.note ?? CURRENCY_HINT}>
        {(field) => <Input size="form" readonly {...field} value={currencyLabel(props.currency)} />}
      </Field>
    </>
  );
}

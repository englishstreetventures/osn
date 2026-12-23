import { currencyOf } from "@cire/places";
import Combobox from "@cire/ui/combobox";
import { Field } from "@shared/ui/ui/field";

import { placeCalled, placeName, searchPlaces } from "../lib/place-words";

const offered = (typed: string) =>
  searchPlaces(typed).map((place) => ({
    value: place.code,
    label: place.name,
    detail: currencyOf(place.code) ?? undefined,
  }));

interface CountryFieldProps {
  /** An ISO 3166 code, or null for none. */
  value: string | null;
  onChange: (country: string | null) => void;
  /** The id of a line that says more about the choice, read out with the field. */
  describedBy?: string;
  disabled?: boolean;
}

/** One country, found by its name or another name for it, with its money at the
 *  row's end. Empty is an answer. */
export default function CountryField(props: CountryFieldProps) {
  return (
    <Field label="Country">
      {(field) => (
        <Combobox
          {...field}
          aria-describedby={
            [field["aria-describedby"], props.describedBy].filter(Boolean).join(" ") || undefined
          }
          name="country"
          placeholder="Type a country"
          value={props.value}
          onChange={props.onChange}
          search={offered}
          labelOf={placeName}
          meantBy={placeCalled}
          empty="No country matches that."
          disabled={props.disabled}
        />
      )}
    </Field>
  );
}

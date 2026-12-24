import { currencyOf } from "@cire/places";
import Combobox from "@cire/ui/combobox";
import { Field } from "@shared/ui/ui/field";
import type { JSX } from "@solidjs/web";

import { placeName } from "../lib/place-names";
import { placeCalled, searchPlaces } from "../lib/place-words";
import { COUNTRY_UNKNOWN_WORDS } from "../lib/settings-refusals";

const options = new Map(
  searchPlaces("").map((place) => [
    place,
    { value: place.code, label: place.name, detail: currencyOf(place.code) ?? undefined },
  ]),
);

const offered = (typed: string) => searchPlaces(typed).map((place) => options.get(place)!);

export interface CountryFieldProps {
  label: JSX.Element;
  hint?: string;
  /** An ISO 3166 code, or null for none. */
  value: string | null;
  onChange: (country: string | null) => void;
  /** Told of text in the field that names no one country, and null once none does. */
  onUnmatched?: (text: string | null) => void;
  /** Whether such text was sent, so the field says what to do about it. */
  refused?: boolean;
  /** The id of a line that says more about the choice, read out with the field. */
  describedBy?: string;
  disabled?: boolean;
}

/** One country, found by its name or another name for it, with its money at the
 *  row's end. Empty is an answer. */
export default function CountryField(props: CountryFieldProps) {
  return (
    <Field
      label={props.label}
      hint={props.hint}
      errors={props.refused ? [COUNTRY_UNKNOWN_WORDS] : undefined}
    >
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
          onUnmatched={props.onUnmatched}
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

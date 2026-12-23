import { Field } from "@shared/ui/ui/field";
import { Input } from "@shared/ui/ui/input";

export const CURRENCY_HINT =
  "Your main currency — the one your budget and payments are counted in, even if some events happen in another country.";

interface PlaceFieldsHeldProps {
  /** The words for the country, or null for none. */
  country: string | null;
  /** The words for the currency. */
  currency: string;
  /** Said under the pair's currency in place of what it is for. */
  note?: string;
}

/** Settings' country and currency as text: for a co-host, who cannot change
 *  them, and in the same boxes while the lists to change them by are read. */
export default function PlaceFieldsHeld(props: PlaceFieldsHeldProps) {
  return (
    <>
      <Field label="Country">
        {(field) => <Input size="form" readonly {...field} value={props.country ?? "Not chosen"} />}
      </Field>
      <Field label="Currency" hint={props.note ?? CURRENCY_HINT}>
        {(field) => <Input size="form" readonly {...field} value={props.currency} />}
      </Field>
    </>
  );
}

import { Field } from "@shared/ui/ui/field";
import { createSignal } from "solid-js";

import DatePicker from "../../src/components/DatePicker";
import PeoplePicker from "../../src/components/PeoplePicker";
import { seat } from "./checklist-server";

/** A date field with the day it is given kept in it. */
export function DateField(props: {
  value?: string | null;
  hint?: string;
  errors?: readonly string[];
}) {
  const [value, setValue] = createSignal(props.value ?? null);
  return (
    <DatePicker
      label="Due"
      value={value()}
      onChange={setValue}
      hint={props.hint}
      errors={props.errors}
    />
  );
}

/** Who holds a task, as its details draw it, with two people to choose from. */
export function WhoField() {
  const [values, setValues] = createSignal<readonly string[]>([]);
  return (
    <Field label="Who">
      {(field) => (
        <PeoplePicker
          label="Who"
          field={field}
          choices={["Ana", "Sam"].map((name) => ({ value: name, label: name, seat: seat(name) }))}
          values={values()}
          onToggle={(one) => setValues((now) => [...now, one])}
          none="Nobody yet"
        />
      )}
    </Field>
  );
}

/** Every change of a button's `aria-expanded` from here on, in order. */
export function turnsOf(button: HTMLElement): () => (string | null)[] {
  const turns: (string | null)[] = [];
  let was = button.getAttribute("aria-expanded");
  const look = () => {
    const now = button.getAttribute("aria-expanded");
    if (now !== was) turns.push(now);
    was = now;
  };
  new MutationObserver(look).observe(button, { attributeFilter: ["aria-expanded"] });
  return () => turns;
}

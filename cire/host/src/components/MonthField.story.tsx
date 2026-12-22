import { createSignal } from "solid-js";

import MonthField from "./MonthField";

/**
 * Rendered by the component lab (`bun run dev:lab`); nothing imports this file
 * at build time. The lab does not resolve the portal's colour ramp, so judge
 * colour in Settings on the portal itself.
 */
export const meta = { title: "cire/host/MonthField", layout: "padded" as const };

const HINT = "Leave this as not decided if you haven't chosen yet.";

function Bench(props: { first: string | null; readOnly?: boolean; disabled?: boolean }) {
  // oxlint-disable-next-line solid/reactivity
  const [value, setValue] = createSignal(props.first);
  return (
    <div class="flex w-72 flex-col gap-3">
      <MonthField
        label="Wedding month"
        value={value()}
        onChange={setValue}
        readOnly={props.readOnly}
        disabled={props.disabled}
        hint={HINT}
      />
      <p class="font-body text-text-muted text-ui-sm">Value: {value() ?? "null"}</p>
    </div>
  );
}

/**
 * A month chosen, not decided, a stored year outside the ten ahead, held while
 * a save is out, and read-only with and without a month.
 *
 * On the second, choose a month: the year fills in with the one it next comes
 * round in. Choose "Not decided" on any: the year empties, and a month chosen
 * again brings back the year it last showed.
 */
export const States = {
  render: () => (
    <div class="flex flex-wrap gap-10">
      <Bench first="2027-06" />
      <Bench first={null} />
      <Bench first="2099-06" />
      <Bench first="2027-06" disabled />
      <Bench first="2027-06" readOnly />
      <Bench first={null} readOnly />
    </div>
  ),
};

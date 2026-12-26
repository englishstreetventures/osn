import Combobox, { type ComboboxOption } from "@cire/ui/combobox";
import { Field } from "@shared/ui/ui/field";
import type { JSX } from "@solidjs/web";
import { createSignal, For, untrack } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/Combobox", layout: "padded" as const };

const THEMES = ["dark", "light"] as const satisfies readonly CireTheme[];

const FLOWERS: readonly ComboboxOption[] = [
  { value: "anemone", label: "Anemone", detail: "spring" },
  { value: "dahlia", label: "Dahlia", detail: "autumn" },
  { value: "gardenia", label: "Gardenia", detail: "summer" },
  { value: "hellebore", label: "Hellebore", detail: "winter" },
  { value: "peony", label: "Peony", detail: "spring" },
  { value: "protea", label: "Protea" },
  { value: "rose", label: "Rose", detail: "summer" },
  { value: "wattle", label: "Wattle", detail: "winter" },
];

const search = (typed: string) =>
  FLOWERS.filter((flower) => flower.label.toLowerCase().includes(typed.trim().toLowerCase()));

const labelOf = (value: string) => FLOWERS.find((flower) => flower.value === value)?.label ?? value;

function CirePanel(props: { theme: CireTheme; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-5 border p-5"
      style={{ ...cireStyle(props.theme), "color-scheme": props.theme }}
      data-theme-panel={props.theme}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      {props.children}
    </div>
  );
}

function Flower(props: { start?: string; errors?: readonly string[]; disabled?: boolean }) {
  const [value, setValue] = createSignal<string | null>(untrack(() => props.start ?? null));
  return (
    <Field label="Flower" errors={props.errors}>
      {(field) => (
        <Combobox
          {...field}
          placeholder="Type a flower"
          value={value()}
          onChange={setValue}
          search={search}
          labelOf={labelOf}
          empty="No flower matches that."
          disabled={props.disabled}
        />
      )}
    </Field>
  );
}

function BothThemes(props: { children: () => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={THEMES}>{(theme) => <CirePanel theme={theme}>{props.children()}</CirePanel>}</For>
    </div>
  );
}

/** Nothing chosen. Type to narrow the list; "zz" matches nothing and says so. */
export const Empty = () => <BothThemes>{() => <Flower />}</BothThemes>;

/** A choice. Press the field: its text is selected and every row is on offer. */
export const Chosen = () => <BothThemes>{() => <Flower start="peony" />}</BothThemes>;

/** Marked wrong by its `Field`: the danger edge, and the sentence that describes it. */
export const Invalid = () => (
  <BothThemes>{() => <Flower errors={["Choose a flower from the list."]} />}</BothThemes>
);

/** While a save is out: at half strength, and a press opens nothing. */
export const Disabled = () => <BothThemes>{() => <Flower start="rose" disabled />}</BothThemes>;

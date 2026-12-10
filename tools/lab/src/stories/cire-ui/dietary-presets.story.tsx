import DietaryPresets from "@cire/ui/dietary-presets";
import type { JSX } from "@solidjs/web";
import { createSignal, For } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/DietaryPresets", layout: "padded" as const };

function CirePanel(props: { theme: CireTheme; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-5 border p-5"
      style={cireStyle(props.theme)}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      {props.children}
    </div>
  );
}

function BothRamps(props: { children: () => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={["dark", "light"] as const}>
        {(theme) => <CirePanel theme={theme}>{props.children()}</CirePanel>}
      </For>
    </div>
  );
}

function Picker(props: { initial: readonly string[]; wrap?: boolean }) {
  const [value, setValue] = createSignal<readonly string[]>(props.initial);
  return <DietaryPresets value={value()} onChange={setValue} wrap={props.wrap} />;
}

/** Wrapped, as the organiser's popover draws it: two ticked, the rest not. */
export const Wrapped = () => (
  <BothRamps>{() => <Picker initial={["vegan", "gluten"]} wrap />}</BothRamps>
);

/** The phone's sideways track, with room round each pill for its ring and focus outline. */
export const Scrolling = () => <BothRamps>{() => <Picker initial={["vegetarian"]} />}</BothRamps>;

/** Nothing ticked: every pill at rest. */
export const NoneTicked = () => <BothRamps>{() => <Picker initial={[]} wrap />}</BothRamps>;

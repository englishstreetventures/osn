import { ProfileHandleInput } from "@shared/ui/ui/profile-handle-input";
import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/Handle field", layout: "padded" as const };

const THEMES = ["dark", "light"] as const satisfies readonly CireTheme[];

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

function BothThemes(props: { children: (theme: CireTheme) => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={THEMES}>
        {(theme) => <CirePanel theme={theme}>{props.children(theme)}</CirePanel>}
      </For>
    </div>
  );
}

/**
 * Empty, at the add-host form's `form` size with its "alice" placeholder: the
 * "@" in the placeholder's colour beside it. Type to see it take the text's
 * colour.
 */
export const Empty = () => (
  <BothThemes>
    {(theme) => (
      <ProfileHandleInput
        size="form"
        placeholder="alice"
        autocomplete="off"
        aria-label={`Musubi handle, ${theme}`}
      />
    )}
  </BothThemes>
);

/** Holding a handle: "@flora212" in one ink, the "@" right against the text. */
export const Filled = () => (
  <BothThemes>
    {(theme) => (
      <ProfileHandleInput
        size="form"
        placeholder="alice"
        value="flora212"
        autocomplete="off"
        aria-label={`Musubi handle, ${theme}`}
      />
    )}
  </BothThemes>
);

/** `aria-invalid` on the input: the danger edge on the box round the "@" and the text. */
export const Invalid = () => (
  <BothThemes>
    {(theme) => (
      <ProfileHandleInput
        size="form"
        placeholder="alice"
        value="no-such-handle"
        autocomplete="off"
        aria-invalid="true"
        aria-label={`Musubi handle, ${theme}`}
      />
    )}
  </BothThemes>
);

/** Disabled while a host is being added: the whole box at half strength, and a press does nothing. */
export const Disabled = () => (
  <BothThemes>
    {(theme) => (
      <ProfileHandleInput
        size="form"
        placeholder="alice"
        value="flora212"
        autocomplete="off"
        disabled
        aria-label={`Musubi handle, ${theme}`}
      />
    )}
  </BothThemes>
);

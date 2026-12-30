import InstantBadge from "@cire/ui/instant-badge";
import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/InstantBadge", layout: "padded" as const };

const THEMES = ["dark", "light"] as const satisfies readonly CireTheme[];

function BothThemes(props: { children: JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={THEMES}>
        {(theme) => (
          <div
            class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col items-start gap-5 border p-5"
            style={{ ...cireStyle(theme), "color-scheme": theme }}
            data-theme-panel={theme}
          >
            <Eyebrow>cire · {theme}</Eyebrow>
            {props.children}
          </div>
        )}
      </For>
    </div>
  );
}

const Line = () => (
  <div class="flex flex-wrap items-center gap-x-3 gap-y-2">
    <span class="text-ui-ink-secondary text-ui-sm">Photos</span>
    <InstantBadge />
  </div>
);

/** Beside the name of what saves as it is changed. */
export const BesideAName = () => (
  <BothThemes>
    <Line />
  </BothThemes>
);

/** In a frame under 12rem, a phone with the browser's text enlarged: a tag that wraps. */
export const NarrowFrame = () => (
  <BothThemes>
    <div class="@container/frame w-44 max-w-full">
      <Line />
    </div>
  </BothThemes>
);

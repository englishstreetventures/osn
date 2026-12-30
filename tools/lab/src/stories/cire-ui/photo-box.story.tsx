import PhotoBox, { StillPhotoBox } from "@cire/ui/photo-box";
import SkeletonOutline from "@cire/ui/skeleton-outline";
import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import { Eyebrow } from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/PhotoBox", layout: "padded" as const };

const THEMES = ["dark", "light"] as const satisfies readonly CireTheme[];

const PHOTO = new URL("/fixtures/avatar-portrait.svg", window.location.origin).toString();
const DEAD = "https://photos.cire.invalid/gone.jpg";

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

/** Two widths: the box keeps 4:3, and the photo fills it, cropped. */
export const Loaded = () => (
  <BothThemes>
    <PhotoBox src={PHOTO} altText="The barn at noon" business="The Barn" class="w-24" />
    <PhotoBox src={PHOTO} altText="The barn at noon" business="The Barn" class="w-60 max-w-full" />
  </BothThemes>
);

/** A photo that never loads leaves the box plain, or with what it is given to draw there. */
export const Dead = () => (
  <BothThemes>
    <PhotoBox src={DEAD} altText="" business="The Barn" class="w-60 max-w-full" />
    <PhotoBox src={DEAD} altText="" business="The Barn" class="w-60 max-w-full">
      <span
        aria-hidden="true"
        class="text-ui-ink-secondary text-ui-2xl grid size-full place-items-center font-light"
      >
        B
      </span>
    </PhotoBox>
  </BothThemes>
);

/** No photo at all: the box holds what it is given, as the plate of a vendor with none. */
export const Empty = () => (
  <BothThemes>
    <PhotoBox src={null} altText="" business="The Barn" class="w-60 max-w-full">
      <span
        aria-hidden="true"
        class="text-ui-ink-secondary text-ui-2xl grid size-full place-items-center font-light"
      >
        B
      </span>
    </PhotoBox>
  </BothThemes>
);

/** The box alone, as a loading outline draws it. */
export const Still = () => (
  <BothThemes>
    <SkeletonOutline>
      <StillPhotoBox class="w-60" />
    </SkeletonOutline>
  </BothThemes>
);

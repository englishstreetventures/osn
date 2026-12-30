import lockup from "@cire/ui/brand/lockup.svg?raw";
import monogram from "@cire/ui/brand/monogram.svg?raw";
import type { JSX } from "@solidjs/web";
import { For } from "solid-js";

import favicon from "../../../../../cire/landing/public/favicon.svg?raw";
import type { Story } from "../../lab/types.ts";
import {
  Caption,
  ContrastCell,
  Eyebrow,
  Gallery,
  Mono,
  Rule,
  Section,
  Swatch,
} from "../design-system/chrome.tsx";
import { siteStyle } from "./cire-brand.ts";
import { cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/Brand", layout: "padded" as const };

const GROUNDS = [
  {
    name: "Landing and guest sites",
    style: siteStyle(),
    ink: "text-ui-accent",
    inkToken: "--ui-accent",
  },
  {
    name: "Host and vendor portals, dark",
    style: cireStyle("dark"),
    ink: "text-ui-ink",
    inkToken: "--ui-ink",
  },
  {
    name: "Host and vendor portals, light",
    style: cireStyle("light"),
    ink: "text-ui-ink",
    inkToken: "--ui-ink",
  },
] as const;

type Ground = (typeof GROUNDS)[number];

function Panel(props: { ground: Ground; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-col gap-5 border p-5"
      style={props.ground.style}
    >
      <Eyebrow>{props.ground.name}</Eyebrow>
      {props.children}
    </div>
  );
}

function Drawing(props: { source: string; label: string; class: string }) {
  return (
    <span class="block shrink-0">
      <span class="sr-only">{props.label}</span>
      <span
        aria-hidden="true"
        class={`block *:w-auto *:overflow-visible ${props.class}`}
        innerHTML={props.source}
      />
    </span>
  );
}

function Pair(props: { size: "large" | "bar" }) {
  const large = () => props.size === "large";
  return (
    <span class={["flex items-center", large() ? "gap-2.5" : "gap-1.25"]}>
      <Drawing source={monogram} label="Cire monogram" class={large() ? "*:h-22" : "*:h-11"} />
      <Drawing source={lockup} label="Cire Weddings" class={large() ? "*:h-13" : "*:h-6.5"} />
    </span>
  );
}

/** The two drawings, together and apart, on each ground they ship on. */
export const Marks: Story = {
  render: () => (
    <Gallery
      title="Cire brand — marks"
      intro={
        <>
          Two drawings, the designer's final artwork, both in <Mono>cire/ui/src/brand/</Mono>. Every
          mark on this page is that file. They take the colour of the text round them: gold on the
          landing page, the ink in the portals. The guest site shows only the tab icon.
        </>
      }
    >
      <Section title="Together">
        <Rule>
          The monogram on the left and the lettering on the right, a large CIRE over a smaller
          WEDDINGS. Large, then at the landing page's size.
        </Rule>
        <div class="flex flex-col gap-4">
          <For each={GROUNDS}>
            {(ground) => (
              <Panel ground={ground}>
                <div class={`flex flex-wrap items-center gap-x-12 gap-y-6 ${ground.ink}`}>
                  <Pair size="large" />
                  <Pair size="bar" />
                </div>
              </Panel>
            )}
          </For>
        </div>
      </Section>
      <Section title="Apart">
        <Rule>
          The monogram stands alone where the lettering has no room: a portal's top bar narrower
          than 42rem, and the browser tab. The lettering never stands alone on a site today.
        </Rule>
        <Panel ground={GROUNDS[0]}>
          <div class="text-ui-accent flex flex-wrap items-end gap-x-12 gap-y-6">
            <div class="flex flex-col gap-3">
              <Drawing source={monogram} label="Cire monogram" class="*:h-30" />
              <Mono>monogram.svg</Mono>
            </div>
            <div class="flex flex-col gap-3">
              <Drawing source={lockup} label="Cire Weddings" class="*:h-20" />
              <Mono>lockup.svg</Mono>
            </div>
          </div>
        </Panel>
      </Section>
    </Gallery>
  ),
};

const ICON_SIZES = [
  { px: 16, class: "*:size-4", use: "tab" },
  { px: 32, class: "*:size-8", use: "tab on a sharp screen" },
  { px: 48, class: "*:size-12", use: "shortcut" },
  { px: 180, class: "*:size-45", use: "phone home screen" },
] as const;

/** The favicon file itself, at the sizes it is seen. */
export const TabIcon: Story = {
  render: () => (
    <Gallery
      title="Cire brand — tab icon"
      intro={
        <>
          The whole monogram in the sites' gold on the sites' green. All four sites ship this one
          file. <Mono>bun run --cwd cire/invites favicon</Mono> draws it from{" "}
          <Mono>monogram.svg</Mono>, so never edit it by hand. The home-screen icon has square
          corners, because the phone rounds them.
        </>
      }
    >
      <div class="flex flex-wrap items-end gap-8">
        <For each={ICON_SIZES}>
          {(size) => (
            <div class="flex flex-col gap-3">
              <Drawing
                source={favicon}
                label={`Cire tab icon at ${size.px} pixels`}
                class={size.class}
              />
              <Caption name={<Mono>{size.px}px</Mono>} value={size.use} />
            </div>
          )}
        </For>
      </div>
    </Gallery>
  ),
};

const SWATCHES = [
  { token: "--ui-ground", name: "Ground" },
  { token: "--ui-surface", name: "Surface" },
  { token: "--ui-accent", name: "Gold" },
  { token: "--ui-ink", name: "Ink" },
] as const;

/** The gold, green and paper each site paints, measured from the page. */
export const Colours: Story = {
  render: () => (
    <Gallery
      title="Cire brand — colours"
      intro={
        <>
          Two sets. The portals paint the designer's near-black green, ivory and gold, with a paler
          gold in light. The landing and guest sites paint a slightly lighter green and a brighter
          gold; a couple can then choose their own colours for their invitation. Each value is read
          back from what the browser painted.
        </>
      }
    >
      <div class="flex flex-col gap-4">
        <For each={GROUNDS}>
          {(ground) => (
            <Panel ground={ground}>
              <div class="flex flex-wrap gap-5">
                <For each={SWATCHES}>
                  {(swatch) => (
                    <div class="flex flex-col gap-2">
                      <span class="text-ui-sm">{swatch.name}</span>
                      <Swatch token={swatch.token} />
                    </div>
                  )}
                </For>
              </div>
              <div class="flex flex-col gap-2">
                <span class="text-ui-sm">The mark on its ground</span>
                <div class="w-40">
                  <ContrastCell fg={ground.inkToken} bg="--ui-ground" min={4.5} sample="CW" />
                </div>
              </div>
            </Panel>
          )}
        </For>
      </div>
    </Gallery>
  ),
};

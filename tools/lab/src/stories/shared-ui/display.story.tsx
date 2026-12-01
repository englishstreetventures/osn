import { Avatar, AvatarFallback, AvatarImage } from "@shared/ui/ui/avatar";
import { Badge, type BadgeProps } from "@shared/ui/ui/badge";
import { Button } from "@shared/ui/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
  type CardPadding,
} from "@shared/ui/ui/card";
import { CopyGlyph } from "@shared/ui/ui/copy-glyph";
import { createSignal, For, onCleanup, type JSX } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import { Caption, Mono, Readout, Rule } from "../design-system/chrome.tsx";

export const meta = { title: "shared/ui/display", layout: "padded" as const };

const BADGE_VARIANTS = [
  "default",
  "secondary",
  "destructive",
  "outline",
] as const satisfies readonly NonNullable<BadgeProps["variant"]>[];
const BADGE_TREATMENTS = ["default", "eyebrow"] as const satisfies readonly NonNullable<
  BadgeProps["treatment"]
>[];

interface BadgeArgs extends StoryArgs {
  label: string;
  variant: (typeof BADGE_VARIANTS)[number];
  treatment: (typeof BADGE_TREATMENTS)[number];
}

/** Every variant in one treatment, labelled with its own name. */
function BadgeRow(props: { treatment: (typeof BADGE_TREATMENTS)[number] }) {
  return (
    <div class="flex flex-wrap items-center gap-2">
      <For each={BADGE_VARIANTS}>
        {(variant) => (
          <Badge variant={variant} treatment={props.treatment}>
            {variant}
          </Badge>
        )}
      </For>
    </div>
  );
}

/**
 * The four variants in both treatments. `eyebrow` is the small-caps label
 * pulse's category pills take.
 */
export const Badges: Story<BadgeArgs> = {
  args: { label: "Sold out", variant: "default", treatment: "default" },
  controls: {
    variant: { kind: "select", options: BADGE_VARIANTS },
    treatment: { kind: "select", options: BADGE_TREATMENTS },
  },
  render: (args) => (
    <div class="flex flex-col gap-6">
      <BadgeRow treatment="default" />
      <BadgeRow treatment="eyebrow" />
      <div>
        <p class="text-meta text-subtle mb-2">Playground</p>
        <Badge variant={args.variant} treatment={args.treatment}>
          {args.label}
        </Badge>
      </div>
    </div>
  ),
};

/** Every badge, captioned with the weight the browser computed for the first. */
function WeightColumn(props: { title: JSX.Element; style?: string }) {
  let rows: HTMLDivElement | undefined;
  return (
    <div class="flex flex-col gap-3" style={props.style}>
      <Caption
        name={props.title}
        value={
          <>
            font-weight{" "}
            <Readout
              of={() => rows?.querySelector(":scope > * > *") ?? undefined}
              property="font-weight"
            />
          </>
        }
      />
      <div ref={rows} class="flex flex-col gap-2">
        <BadgeRow treatment="default" />
        <BadgeRow treatment="eyebrow" />
      </div>
    </div>
  );
}

/**
 * `Badge` sets its label at the contract's title weight, `--ui-weight-title`,
 * and at 600 where an app does not map it. The left column lends `initial`,
 * the guaranteed-invalid value, so it draws what an app that maps nothing
 * draws, pulse among them, whatever the lab's own stylesheet maps (Musubi's
 * 500); the right sets the token to 500 on its wrapper, and every badge inside
 * follows.
 */
export const BadgeWeights = () => (
  <div class="flex flex-col gap-6">
    <div class="flex flex-wrap items-start gap-10">
      <WeightColumn title="No token set" style="--ui-weight-title: initial" />
      <WeightColumn title={<Mono>--ui-weight-title: 500</Mono>} style="--ui-weight-title: 500" />
    </div>
    <Rule>
      An app maps <Mono>--ui-weight-title</Mono> once, in its own stylesheet, and every shared part
      that reads it follows. Each caption is what the browser computed, not what the stylesheet
      says.
    </Rule>
  </div>
);

/**
 * `AvatarImage` and `AvatarFallback` are siblings, not a fallback chain — the
 * image sits on top and the fallback shows through whenever it fails to load
 * or is absent. The broken-source row below is the load-failure case, not a
 * mistake.
 */
export const Avatars = () => (
  <div class="flex items-end gap-4">
    <Avatar class="size-8">
      <AvatarFallback>AC</AvatarFallback>
    </Avatar>
    <Avatar class="size-10">
      <AvatarFallback>MB</AvatarFallback>
    </Avatar>
    <Avatar class="size-14">
      <AvatarFallback>JD</AvatarFallback>
    </Avatar>
    <Avatar class="size-14">
      {/* Deliberately unresolvable: shows what a failed load looks like. */}
      <AvatarImage src="/does-not-exist.png" alt="" />
      <AvatarFallback>404</AvatarFallback>
    </Avatar>
  </div>
);

export const Cards = () => (
  <div class="flex flex-wrap items-start gap-4">
    <Card class="w-80">
      <CardHeader>
        <CardTitle>Rooftop, Friday</CardTitle>
        <CardDescription>Carlton North · 7:00pm</CardDescription>
      </CardHeader>
      <CardContent>
        <p class="text-body text-muted-foreground">
          Header, content and footer are separate parts, so a card with no footer simply leaves it
          out.
        </p>
      </CardContent>
      <CardFooter class="gap-2">
        <Button size="sm">Going</Button>
        <Button size="sm" variant="outline">
          Maybe
        </Button>
      </CardFooter>
    </Card>

    <Card class="w-80">
      <CardHeader>
        <CardTitle>Header only</CardTitle>
        <CardDescription>No content, no footer.</CardDescription>
      </CardHeader>
    </Card>

    <Card class="w-80" padding="sm">
      <p class="text-body text-muted-foreground">
        A bare card. The parts are optional — this one is just the surface.
      </p>
    </Card>
  </div>
);

/** What each sized padding step paints. */
const PADDING_USE = {
  sm: "16px at every width",
  md: "20px at every width",
  lg: "24px at every width",
  section: "A whole section of a page: 12px below 768px, 20px from it",
} satisfies Record<Exclude<CardPadding, "none">, string>;

/**
 * A bare card at each sized step, captioned with the padding the browser
 * painted. `section` steps with the window, not the card, so its caption reads
 * again as the window crosses 768px.
 */
export const CardPaddings = () => {
  const wide = window.matchMedia("(min-width: 768px)");
  const [isWide, setWide] = createSignal(wide.matches);
  const follow = () => setWide(wide.matches);
  wide.addEventListener("change", follow);
  onCleanup(() => wide.removeEventListener("change", follow));
  return (
    <div class="flex flex-col gap-6">
      <div class="flex flex-wrap items-start gap-4">
        <For each={Object.keys(PADDING_USE) as (keyof typeof PADDING_USE)[]}>
          {(padding) => {
            let card: HTMLDivElement | undefined;
            return (
              <div class="flex w-72 flex-col gap-3">
                <Caption
                  name={<Mono>padding="{padding}"</Mono>}
                  value={
                    <>
                      padding <Readout of={() => card} property="padding-left" revision={isWide} />
                    </>
                  }
                />
                <Card padding={padding} ref={(el) => (card = el)}>
                  <p class="text-body text-muted-foreground">{PADDING_USE[padding]}.</p>
                </Card>
              </div>
            );
          }}
        </For>
      </div>
      <Rule>
        Narrow the window under 768px to see <Mono>section</Mono> give its rows 12px; every other
        step holds at every width.
      </Rule>
    </div>
  );
};

/**
 * The copy glyph: alone in each tone, then leading an outline `Button`'s
 * words, as auth-ui's Copy buttons draw it (`tertiary`, Musubi's resting-icon
 * ink) and as pulse and `@cire/ui` draw it (`current`, the label's own ink).
 * 14px beside the words; the light · dark toggle shows both inks.
 */
export const CopyGlyphs = () => (
  <div class="flex flex-col gap-4">
    <div class="flex items-end gap-6">
      <Caption name={<CopyGlyph />} value={<Mono>tone="current"</Mono>} />
      <Caption name={<CopyGlyph tone="tertiary" />} value={<Mono>tone="tertiary"</Mono>} />
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <Button variant="outline">
        <CopyGlyph tone="tertiary" />
        Copy
      </Button>
      <Button variant="outline">
        <CopyGlyph />
        Copy link
      </Button>
      <Button variant="outline" disabled>
        <CopyGlyph tone="tertiary" />
        Copy
      </Button>
    </div>
  </div>
);

/** One card under a wrapper that sets the title weight, captioned with what the browser computed. */
function TitleWeightCard(props: { weight: string; title: string; detail: string }) {
  let title: HTMLHeadingElement | undefined;
  return (
    <div class="flex flex-col gap-3" style={{ "--ui-weight-title": props.weight }}>
      <Caption
        name={<Mono>--ui-weight-title: {props.weight}</Mono>}
        value={
          <>
            font-weight <Readout of={() => title} property="font-weight" />
          </>
        }
      />
      <Card class="w-80">
        <CardHeader>
          <CardTitle ref={(el) => (title = el)}>{props.title}</CardTitle>
          <CardDescription>{props.detail}</CardDescription>
        </CardHeader>
      </Card>
    </div>
  );
}

/**
 * `CardTitle` sets its title at the contract's title weight,
 * `--ui-weight-title`, and at 600 where an app does not map it. The left card
 * lends `initial`, the guaranteed-invalid value, so it draws what an app that
 * maps nothing draws whatever the lab's own stylesheet maps; the right sets the
 * token to 500 on its wrapper. A card is not portalled, so a wrapper's style
 * reaches the title.
 */
export const CardTitleWeights = () => (
  <div class="flex flex-col gap-6">
    <div class="flex flex-wrap items-start gap-4">
      <TitleWeightCard weight="initial" title="Rooftop, Friday" detail="Carlton North · 7:00pm" />
      <TitleWeightCard weight="500" title="Garden, Saturday" detail="Brunswick · 2:00pm" />
    </div>
    <Rule>
      An app maps <Mono>--ui-weight-title</Mono> once, in its own stylesheet, and every shared part
      that reads it follows. Each caption is what the browser computed, not what the stylesheet
      says.
    </Rule>
  </div>
);

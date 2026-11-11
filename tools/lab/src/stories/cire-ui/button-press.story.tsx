import Button, { type ButtonSize, type ButtonVariant } from "@cire/ui/button";
import { For, type JSX } from "solid-js";

import type { Story, StoryArgs } from "../../lab/types.ts";
import {
  Caption,
  Eyebrow,
  Gallery,
  Mono,
  Readout,
  Rule,
  Section,
} from "../design-system/chrome.tsx";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

/**
 * Candidate press looks for `@cire/ui`'s `Button`, for the owner to choose
 * between. Each look is passed through `class` at the call site, so the
 * component itself is untouched until one is chosen.
 *
 * A. Scale: the button shrinks to 0.97 while held.
 * B. Scale and a deeper tone: A, plus the button's own ink at 12% laid over
 *    its fill while held — an inset shadow, so it sits under the label. Only
 *    the boxed variants take the tone; a borderless one has no fill to deepen.
 * C. Tone only: B's tone with no movement — what B would show under reduced
 *    motion if the tone is kept there.
 *
 * The press arrives on `--dur-fast` and leaves on the release step the
 * controls pick, both on `--ease-out`. The scale sits behind `motion-safe:`,
 * since the apps' reduced-motion switch zeroes durations and would still let
 * a transform land. Nothing presses while the button is `aria-disabled` or
 * `aria-busy`; a `disabled` one takes no pointer and no focus already.
 */
export const meta = { title: "cire/ui/Button press — candidates", layout: "padded" as const };

type ThemeChoice = CireTheme | "both";
const THEME_OPTIONS = ["both", "dark", "light"] as const;
const themesFor = (choice: ThemeChoice): CireTheme[] =>
  choice === "both" ? ["dark", "light"] : [choice];

type Candidate = "A. Scale" | "B. Scale and a deeper tone" | "C. Tone only";
const CANDIDATES = [
  "A. Scale",
  "B. Scale and a deeper tone",
  "C. Tone only",
] as const satisfies readonly Candidate[];

const RELEASES = ["fast", "base", "slow"] as const;
type Release = (typeof RELEASES)[number];

const LADDERS = ["desk", "touch"] as const;
type Ladder = (typeof LADDERS)[number];

const SPEEDS = ["1×", "4× slower"] as const;
type Speed = (typeof SPEEDS)[number];

/**
 * The apps' ladder (`cire/host/src/styles/global.css`): the touch steps, and
 * the shorter desk steps a fine pointer gets. The lab declares neither.
 */
const LADDER = {
  desk: {
    "--dur-fast": "calc(90ms * var(--motion-scale))",
    "--dur-base": "calc(150ms * var(--motion-scale))",
    "--dur-slow": "calc(200ms * var(--motion-scale))",
  },
  touch: {
    "--dur-fast": "calc(120ms * var(--motion-scale))",
    "--dur-base": "calc(200ms * var(--motion-scale))",
    "--dur-slow": "calc(320ms * var(--motion-scale))",
  },
} satisfies Readonly<Record<Ladder, JSX.CSSProperties>>;

const RELEASE = {
  fast: "var(--dur-fast)",
  base: "var(--dur-base)",
  slow: "var(--dur-slow)",
} satisfies Readonly<Record<Release, string>>;

const SPEED = { "1×": "1", "4× slower": "4" } satisfies Readonly<Record<Speed, string>>;

function motionStyle(ladder: Ladder, release: Release, speed: Speed): JSX.CSSProperties {
  return {
    "--motion-scale": SPEED[speed],
    ...LADDER[ladder],
    "--ease-out": "cubic-bezier(0.22, 1, 0.36, 1)",
    "--press-release": RELEASE[release],
  };
}

/**
 * Every candidate's transition: `Button`'s colour fade on `--dur-fast`, plus
 * the scale and the tone on the release step; while held, everything on
 * `--dur-fast`, so the press lands under a quick tap. A browser takes a
 * transition from the state it moves to, so the press runs on the held clock
 * and the release on the rest clock.
 */
const FADE =
  "transition-[color,background-color,border-color,text-decoration-color,box-shadow,scale] " +
  "duration-[var(--dur-fast),var(--dur-fast),var(--dur-fast),var(--dur-fast),var(--press-release),var(--press-release)] " +
  "ease-out not-aria-disabled:not-aria-busy:active:duration-(--dur-fast)";

const SCALE = "motion-safe:not-aria-disabled:not-aria-busy:active:scale-97";

/**
 * The tone at rest is the same shadow fully clear, so only its colour moves:
 * from no shadow at all, the spread would sweep in from the edge.
 */
const TONE =
  "inset-shadow-[0_0_0_100vmax_transparent] " +
  "not-aria-disabled:not-aria-busy:active:inset-shadow-[0_0_0_100vmax_color-mix(in_oklab,currentColor_12%,transparent)]";

const HELD_SCALE = "scale-97";
const HELD_TONE = "inset-shadow-[0_0_0_100vmax_color-mix(in_oklab,currentColor_12%,transparent)]";

/** The variants that draw no box (`button.tsx`'s `BORDERLESS`): no fill, so no tone. */
const BORDERLESS = new Set<ButtonVariant>(["link", "subtle", "touchLink", "bare", "bareDanger"]);

/** A candidate's classes for one variant: live, or held in its pressed look. */
function pressClass(candidate: Candidate, variant: ButtonVariant, held: boolean): string {
  const parts = [FADE];
  if (candidate !== "C. Tone only") parts.push(held ? HELD_SCALE : SCALE);
  if (candidate !== "A. Scale" && !BORDERLESS.has(variant)) parts.push(held ? HELD_TONE : TONE);
  return parts.join(" ");
}

/** A label each variant carries somewhere in cire. */
const LABEL = {
  primary: "Save changes",
  cta: "Enter your code",
  outline: "Add an event",
  quiet: "Export guests",
  bar: "Search",
  quietDanger: "Deactivate",
  choice: "Phone",
  glass: "Desktop",
  tile: "Open dashboard",
  dashed: "Create a wedding",
  field: "Vegetarian, no nuts",
  danger: "Delete wedding",
  chip: "See details",
  round: "Close",
  link: "View listing",
  subtle: "Cancel",
  touchLink: "Sign out",
  bare: "Show more",
  bareDanger: "Remove",
} as const satisfies Readonly<Record<ButtonVariant, string>>;

const GROUPS: readonly { name: string; variants: readonly ButtonVariant[] }[] = [
  { name: "Commit", variants: ["primary", "cta"] },
  { name: "Secondary", variants: ["outline", "quiet", "bar", "dashed"] },
  { name: "Destructive", variants: ["danger", "quietDanger", "bareDanger"] },
  { name: "Text", variants: ["link", "subtle", "touchLink"] },
  { name: "Glyph", variants: ["bare"] },
  { name: "Field", variants: ["field"] },
  { name: "Chrome", variants: ["chip", "round"] },
  { name: "State and fill", variants: ["choice", "glass", "tile"] },
];

/** The handful a screen shows most, for the side-by-side. */
const COMMON: readonly ButtonVariant[] = [
  "primary",
  "outline",
  "quiet",
  "danger",
  "choice",
  "tile",
  "link",
  "bare",
];

/** A glyph for the variants whose content is one. */
function glyphFor(variant: ButtonVariant): string | undefined {
  if (variant === "round") return "×";
  if (variant === "bare" || variant === "bareDanger") return variant === "bare" ? "↓" : "✕";
  return undefined;
}

function Specimen(props: {
  candidate: Candidate;
  variant: ButtonVariant;
  size?: ButtonSize;
  held?: boolean;
  label?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  ariaBusy?: boolean;
  class?: string;
  ref?: (el: HTMLButtonElement) => void;
}) {
  const label = () => props.label ?? LABEL[props.variant];
  const glyph = () => glyphFor(props.variant);
  return (
    <Button
      ref={props.ref}
      variant={props.variant}
      size={props.size ?? (glyph() ? "icon" : "md")}
      disabled={props.disabled}
      aria-disabled={props.ariaDisabled ? "true" : undefined}
      aria-busy={props.ariaBusy ? "true" : undefined}
      aria-label={label()}
      // A chosen `choice` and `glass`, so their ring and glass are under the tone.
      aria-pressed={props.variant === "choice" || props.variant === "glass" ? "true" : undefined}
      class={`${pressClass(props.candidate, props.variant, props.held === true)}${
        props.class ? ` ${props.class}` : ""
      }`}
    >
      {glyph() ? <span aria-hidden="true">{glyph()}</span> : label()}
    </Button>
  );
}

function CirePanel(props: { theme: CireTheme; motion: JSX.CSSProperties; children: JSX.Element }) {
  return (
    <div
      class="rounded-ui-lg border-ui-hairline bg-ui-ground text-ui-ink flex min-w-0 flex-1 basis-80 flex-col gap-5 border p-5"
      style={{ ...cireStyle(props.theme), ...props.motion }}
    >
      <Eyebrow>cire · {props.theme}</Eyebrow>
      {props.children}
    </div>
  );
}

function Panels(props: {
  theme: ThemeChoice;
  motion: JSX.CSSProperties;
  children: () => JSX.Element;
}) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={themesFor(props.theme)}>
        {(theme) => (
          <CirePanel theme={theme} motion={props.motion}>
            {props.children()}
          </CirePanel>
        )}
      </For>
    </div>
  );
}

interface MotionArgs extends StoryArgs {
  cireTheme: ThemeChoice;
  release: Release;
  ladder: Ladder;
  speed: Speed;
}

interface CandidateArgs extends MotionArgs {
  candidate: Candidate;
}

const MOTION_ARGS: MotionArgs = {
  cireTheme: "both",
  release: "base",
  ladder: "desk",
  speed: "1×",
};

const motionControls = {
  cireTheme: { kind: "select" as const, options: THEME_OPTIONS },
  release: { kind: "select" as const, options: RELEASES },
  ladder: { kind: "select" as const, options: LADDERS },
  speed: { kind: "select" as const, options: SPEEDS },
};

const candidateControls = {
  ...motionControls,
  candidate: { kind: "select" as const, options: CANDIDATES },
};

/** The intro every story shares: what the controls do. */
function Timing() {
  return (
    <>
      The press arrives on <Mono>--dur-fast</Mono> and lets go on the <Mono>release</Mono> step,
      both on <Mono>--ease-out</Mono>. <Mono>ladder</Mono> picks the desk steps (90 / 150 / 200ms, a
      fine pointer) or the touch steps (120 / 200 / 320ms); <Mono>4× slower</Mono> stretches both so
      the curve can be seen. The scale sits behind reduced motion: with it on in the system, A and B
      do not move here.
    </>
  );
}

/** One row of live specimens over the same specimens held pressed. */
function PressRow(props: { candidate: Candidate; variants: readonly ButtonVariant[] }) {
  return (
    <div class="flex flex-col gap-3">
      <div class="flex flex-col gap-1.5">
        <Mono muted>press these</Mono>
        <div class="flex flex-wrap items-center gap-3">
          <For each={props.variants}>
            {(variant) => <Specimen candidate={props.candidate} variant={variant} />}
          </For>
        </div>
      </div>
      <div class="flex flex-col gap-1.5">
        <Mono muted>held</Mono>
        <div class="flex flex-wrap items-center gap-3">
          <For each={props.variants}>
            {(variant) => <Specimen candidate={props.candidate} variant={variant} held />}
          </For>
        </div>
      </div>
    </div>
  );
}

/**
 * The three looks on the buttons a screen shows most, each live over its held
 * look.
 */
export const SideBySide: Story<MotionArgs> = {
  args: MOTION_ARGS,
  controls: motionControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — press candidates"
      intro={
        <>
          Three press looks on the same buttons. Press each, and hold one to see where it settles;
          the second row holds every button pressed, under the one at rest. A shrinks; B shrinks and
          deepens the fill with the button's own ink at 12%; C deepens without moving. <Timing />
        </>
      }
    >
      <Panels theme={args.cireTheme} motion={motionStyle(args.ladder, args.release, args.speed)}>
        {() => (
          <For each={CANDIDATES}>
            {(candidate) => (
              <Section title={candidate}>
                <PressRow candidate={candidate} variants={COMMON} />
              </Section>
            )}
          </For>
        )}
      </Panels>
    </Gallery>
  ),
};

/** One candidate on every variant, grouped by job. */
export const EveryVariant: Story<CandidateArgs> = {
  args: { ...MOTION_ARGS, candidate: "B. Scale and a deeper tone" },
  controls: candidateControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — one press look, every variant"
      intro={
        <>
          The nineteen variants under one look. The borderless ones — <Mono>link</Mono>,{" "}
          <Mono>subtle</Mono>, <Mono>touchLink</Mono>, <Mono>bare</Mono>, <Mono>bareDanger</Mono> —
          have no fill, so they take the scale alone, and under C nothing. <Mono>choice</Mono> and{" "}
          <Mono>glass</Mono> are drawn chosen, so their ring and glass sit under the tone.{" "}
          <Timing />
        </>
      }
    >
      <Panels theme={args.cireTheme} motion={motionStyle(args.ladder, args.release, args.speed)}>
        {() => (
          <For each={GROUPS}>
            {(group) => (
              <Section title={group.name}>
                <PressRow candidate={args.candidate} variants={group.variants} />
              </Section>
            )}
          </For>
        )}
      </Panels>
    </Gallery>
  ),
};

/** A held specimen, captioned with its painted width and how far it moved in. */
function WideSpecimen(props: {
  candidate: Candidate;
  variant: ButtonVariant;
  size: ButtonSize;
  label: string;
  class: string;
  held?: boolean;
}) {
  let el: HTMLButtonElement | undefined;
  return (
    <div class="flex w-full flex-col items-start gap-2">
      <Specimen
        candidate={props.candidate}
        variant={props.variant}
        size={props.size}
        label={props.label}
        held={props.held}
        class={props.class}
        ref={(node) => {
          el = node;
        }}
      />
      <Caption
        name={
          <Mono>
            {props.variant} · {props.size} · {props.held ? "held" : "press it"}
          </Mono>
        }
        value={
          <>
            width <Readout of={() => el} property="width" /> · scale{" "}
            <Readout of={() => el} property="scale" />
          </>
        }
      />
    </div>
  );
}

/**
 * A ratio moves a wide block further than a pill: at 0.97 a 384px block
 * comes in about 6px a side, a 150px pill about 2px.
 */
export const Wide: Story<CandidateArgs> = {
  args: { ...MOTION_ARGS, candidate: "A. Scale" },
  controls: candidateControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — a wide block pressed"
      intro={
        <>
          The same ratio on a full-width action (the guest site's commit on a phone) and a{" "}
          <Mono>tile</Mono> (a wedding in the portal's list). Each live button sits over its held
          twin; the caption reads the laid-out width and the painted scale. At 0.97 a 384px block
          comes in about 6px a side, against about 2px for a pill: judge whether that reads as a
          press or as a jolt. <Timing />
        </>
      }
    >
      <Panels theme={args.cireTheme} motion={motionStyle(args.ladder, args.release, args.speed)}>
        {() => (
          <div class="flex max-w-sm flex-col gap-6">
            <For each={[false, true]}>
              {(held) => (
                <WideSpecimen
                  candidate={args.candidate}
                  variant="cta"
                  size="lg"
                  label="Send our reply"
                  class="w-full"
                  held={held}
                />
              )}
            </For>
            <For each={[false, true]}>
              {(held) => (
                <WideSpecimen
                  candidate={args.candidate}
                  variant="tile"
                  size="md"
                  label="Ana and Tom · 14 March 2027"
                  class="h-24 w-full"
                  held={held}
                />
              )}
            </For>
          </div>
        )}
      </Panels>
    </Gallery>
  ),
};

/**
 * The states that must not press: `disabled`, `aria-disabled` and
 * `aria-busy`, beside one that does. And the keyboard: Space holds the press
 * while it is down; Enter fires on key-down and no engine marks `:active` for
 * it.
 */
export const Unavailable: Story<CandidateArgs> = {
  args: { ...MOTION_ARGS, candidate: "B. Scale and a deeper tone" },
  controls: candidateControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — what does not press"
      intro={
        <>
          Press each. Only the first moves: <Mono>disabled</Mono> takes no pointer,{" "}
          <Mono>aria-disabled</Mono> and <Mono>aria-busy</Mono> keep their tab stop and are gated
          out. Tab to the first and hold Space: it stays pressed until the key comes up. Press Enter
          on it: it fires without a press, because no browser marks <Mono>:active</Mono> for Enter.{" "}
          <Timing />
        </>
      }
    >
      <Panels theme={args.cireTheme} motion={motionStyle(args.ladder, args.release, args.speed)}>
        {() => (
          <>
            <Section title="Unavailable">
              <div class="flex flex-wrap items-center gap-3">
                <Specimen candidate={args.candidate} variant="primary" label="Presses" />
                <Specimen candidate={args.candidate} variant="primary" label="Disabled" disabled />
                <Specimen
                  candidate={args.candidate}
                  variant="primary"
                  label="Aria-disabled"
                  ariaDisabled
                />
                <Specimen candidate={args.candidate} variant="primary" label="Busy" ariaBusy />
                <Specimen candidate={args.candidate} variant="quiet" label="Busy" ariaBusy />
              </div>
            </Section>
            <Section title="What to look at">
              <Rule>
                Nothing but <Mono>Presses</Mono> shrinks or darkens, by pointer or by Space.
              </Rule>
            </Section>
          </>
        )}
      </Panels>
    </Gallery>
  ),
};

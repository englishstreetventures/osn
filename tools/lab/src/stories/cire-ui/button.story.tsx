import Button, { type ButtonSize, type ButtonVariant } from "@cire/ui/button";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, onCleanup, onSettled } from "solid-js";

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
import { computed, themeVersion } from "../design-system/measure.ts";
import { type CireTheme, cireStyle } from "./cire-mapping.ts";

export const meta = { title: "cire/ui/Button", layout: "padded" as const };

type ThemeChoice = CireTheme | "both";

const BRAND = {
  dark: {
    "--brand-ink": "oklch(83% 0.09 142)",
    "--brand-wash": "oklch(42% 0.08 142 / 0.55)",
  },
  light: {
    "--brand-ink": "oklch(44% 0.062 74)",
    "--brand-wash": "oklch(77% 0.066 83 / 0.3)",
  },
} as const satisfies Record<CireTheme, JSX.CSSProperties>;

const THEME_OPTIONS = ["both", "dark", "light"] as const;

const VARIANTS = [
  "primary",
  "cta",
  "outline",
  "quiet",
  "bar",
  "quietDanger",
  "choice",
  "toggle",
  "glass",
  "tile",
  "dashed",
  "field",
  "danger",
  "chip",
  "round",
  "link",
  "subtle",
  "touchLink",
  "bare",
  "bareDanger",
] as const satisfies readonly ButtonVariant[];

const SIZES = ["sm", "md", "lg", "form", "icon", "swatch"] as const satisfies readonly ButtonSize[];

const GROUPS: readonly { name: string; variants: readonly ButtonVariant[] }[] = [
  { name: "Commit", variants: ["primary", "cta"] },
  { name: "Secondary", variants: ["outline", "quiet", "bar", "dashed"] },
  { name: "Destructive", variants: ["danger", "quietDanger", "bareDanger"] },
  { name: "Text", variants: ["link", "subtle", "touchLink"] },
  { name: "Glyph", variants: ["bare"] },
  { name: "Field", variants: ["field"] },
  { name: "Chrome", variants: ["chip", "round"] },
  { name: "State and fill", variants: ["choice", "toggle", "glass", "tile"] },
];

const LABEL = {
  primary: "Save changes",
  cta: "Enter your code",
  outline: "Add an event",
  quiet: "Export guests",
  bar: "Search and jump to",
  quietDanger: "Deactivate",
  choice: "Phone",
  toggle: "Seat 2 together",
  glass: "Desktop",
  tile: "Open dashboard",
  dashed: "Plan another wedding",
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

function themesFor(choice: ThemeChoice): CireTheme[] {
  return choice === "both" ? ["dark", "light"] : [choice];
}

function Specimen(props: {
  variant: ButtonVariant;
  size: ButtonSize;
  label?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  ariaBusy?: boolean;
  class?: string;
  ref?: (el: HTMLButtonElement) => void;
  extra?: { role?: "radio"; "aria-pressed"?: "true" | "false"; "aria-checked"?: "true" | "false" };
}) {
  const label = () => props.label ?? LABEL[props.variant];
  return (
    <Button
      ref={props.ref}
      variant={props.variant}
      size={props.size}
      disabled={props.disabled}
      aria-disabled={props.ariaDisabled ? "true" : undefined}
      aria-busy={props.ariaBusy ? "true" : undefined}
      aria-label={label()}
      class={props.class}
      {...props.extra}
    >
      {props.variant === "round" ? (
        <span aria-hidden="true">×</span>
      ) : props.size === "icon" ? (
        <span aria-hidden="true">+</span>
      ) : props.size === "swatch" ? (
        <span aria-hidden="true" class="bg-ui-accent-soft block h-10 w-10" />
      ) : (
        label()
      )}
    </Button>
  );
}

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

function Panels(props: { theme: ThemeChoice; children: (theme: CireTheme) => JSX.Element }) {
  return (
    <div class="flex flex-wrap items-start gap-6">
      <For each={themesFor(props.theme)}>
        {(theme) => <CirePanel theme={theme}>{props.children(theme)}</CirePanel>}
      </For>
    </div>
  );
}

interface ThemeArgs extends StoryArgs {
  cireTheme: ThemeChoice;
}

const themeControl = { cireTheme: { kind: "select" as const, options: THEME_OPTIONS } };

/**
 * Every variant at every size, grouped by job. Read across a row for the five
 * sizes of one variant, and down the page for the variants.
 */
export const Variants: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button"
      intro={
        <>
          Twenty variants, six sizes, inside cire's <Mono>--ui-*</Mono> mapping. Actions are pills;
          a <Mono>tile</Mono>, a <Mono>field</Mono> and the <Mono>swatch</Mono> size take the 14px
          field corner. Labels are written in sentence case and shown as written. Point at an{" "}
          <Mono>outline</Mono>: its edge turns full gold and nothing fills. cire's fonts are not
          loaded here, so the type is the lab's: judge the face in the app.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {() => (
          <For each={GROUPS}>
            {(group) => (
              <div class="flex flex-col gap-3">
                <h2 class="text-ui-sm text-ui-ink font-semibold">{group.name}</h2>
                <For each={group.variants}>
                  {(variant) => (
                    <div class="flex flex-col gap-1.5">
                      <Mono muted>{variant}</Mono>
                      <div class="flex flex-wrap items-center gap-3">
                        <For each={SIZES}>
                          {(size) => <Specimen variant={variant} size={size} />}
                        </For>
                      </div>
                    </div>
                  )}
                </For>
              </div>
            )}
          </For>
        )}
      </Panels>
    </Gallery>
  ),
};

/**
 * The portals' one pill language: the two tokens the host and vendor portals
 * set (`--pill-ground`, `--pill-sm-height`) and the guest site does not, side
 * by side. The lab's cire mapping carries the contract only, so this story
 * sets them on its own panel as the portals' stylesheets do.
 */
export const PortalPills: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button — the portals' pills"
      intro={
        <>
          With the portals' tokens every pill but <Mono>primary</Mono> sits on the glass track's
          ground and a small pill is 28px, level with the strip; without them (the guest site) the
          pills stay clear and a small one keeps its 31px. <Mono>glass</Mono> wears the strip's
          glass when chosen; point at an unchosen one to see it go halfway. An open{" "}
          <Mono>quiet</Mono> button holds its hover look. A <Mono>bar</Mono> icon button lifts its
          ground to 60% under the pointer, in the body ink with a gold edge, and stands on the
          raised surface while open.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {() => (
          <>
            <For each={[true, false]}>
              {(portal) => (
                <Section title={portal ? "Portal tokens set" : "No tokens (the guest site)"}>
                  <div
                    class="flex flex-wrap items-center gap-2"
                    style={
                      portal
                        ? ({
                            "--pill-ground":
                              "color-mix(in oklab, var(--ui-surface) 30%, transparent)",
                            "--pill-sm-height": "1.75rem",
                          } as JSX.CSSProperties)
                        : undefined
                    }
                  >
                    <Specimen variant="primary" size="sm" label="Save" />
                    <Specimen variant="outline" size="sm" label="Download events" />
                    <Specimen variant="quiet" size="sm" label="Record" />
                    <Specimen variant="danger" size="sm" label="Delete" />
                    <Specimen variant="quiet" size="icon" label="Allow everyone" />
                    <Specimen
                      variant="glass"
                      size="sm"
                      label="Desktop"
                      extra={{ "aria-pressed": "true" }}
                    />
                    <Specimen
                      variant="glass"
                      size="sm"
                      label="Phone"
                      extra={{ "aria-pressed": "false" }}
                    />
                    <Button
                      variant="quiet"
                      size="icon"
                      aria-label="Household actions, open"
                      aria-expanded="true"
                    >
                      <span aria-hidden="true">⋯</span>
                    </Button>
                    <Specimen variant="bar" size="icon" label="Add household" />
                    <Button
                      variant="bar"
                      size="icon"
                      aria-label="What the reply icons mean, open"
                      aria-expanded="true"
                    >
                      <span aria-hidden="true">i</span>
                    </Button>
                    <Specimen variant="bar" size="sm" label="⌘K" />
                  </div>
                </Section>
              )}
            </For>
            <Section title="Beside a form field (form, 34px)">
              <div class="flex flex-wrap items-center gap-2">
                <Specimen variant="primary" size="form" label="Add item" />
                <Specimen variant="quiet" size="form" label="Cancel" />
                <Specimen variant="field" size="form" label="Vegetarian" />
              </div>
            </Section>
          </>
        )}
      </Panels>
    </Gallery>
  ),
};

/**
 * Every variant locked with `aria-disabled` beside the same one unlocked.
 * Point at each: only the unlocked one answers.
 */
export const Locked: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button — locked"
      intro={
        <>
          A locked button keeps its tab stop and swallows the click through{" "}
          <Mono>aria-disabled</Mono>. Under the pointer it looks as it does at rest, in every
          variant. Every variant but <Mono>choice</Mono> also fades to 40%.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {() => (
          <For each={VARIANTS}>
            {(variant) => (
              <div class="flex flex-col gap-1.5">
                <Mono muted>{variant}</Mono>
                <div class="flex flex-wrap items-end gap-6">
                  <div class="flex flex-col items-start gap-1">
                    <Mono muted>unlocked</Mono>
                    <Specimen variant={variant} size="md" />
                  </div>
                  <div class="flex flex-col items-start gap-1">
                    <Mono muted>locked</Mono>
                    <Specimen variant={variant} size="md" ariaDisabled />
                  </div>
                </div>
              </div>
            )}
          </For>
        )}
      </Panels>
    </Gallery>
  ),
};

/**
 * The states a call site sets rather than the pointer: unavailable two ways,
 * and chosen two ways. Hover and keyboard focus need a pointer and a key, so
 * try them here by hand.
 */
export const States: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button — states"
      intro={
        <>
          <Mono>disabled</Mono> leaves the tab order; <Mono>aria-disabled</Mono> keeps its tab stop
          and swallows the click. A <Mono>choice</Mono> is marked the same whether its group reads{" "}
          <Mono>aria-pressed</Mono> or <Mono>aria-checked</Mono>. A <Mono>choice</Mono> locked with{" "}
          <Mono>aria-disabled</Mono> keeps its look, so the answer just given stays legible while it
          saves. The chosen one wears a 2px ring. Point at an unchosen choice: it goes halfway to
          chosen, with a 1px ring. Tab into a panel to see the focus ring follow the pill.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {(theme) => (
          <>
            <Section title="Unavailable">
              <div class="flex flex-wrap items-center gap-3">
                <Specimen variant="primary" size="md" label="Rest" />
                <Specimen variant="primary" size="md" label="Disabled" disabled />
                <Specimen variant="primary" size="md" label="Aria-disabled" ariaDisabled />
                <Specimen variant="quiet" size="md" label="Disabled" disabled />
                <Specimen variant="link" size="md" label="Disabled link" disabled />
              </div>
            </Section>
            <Section title="Chosen, as a toggle group">
              <fieldset class="flex flex-wrap items-center gap-2">
                <legend class="sr-only">Preview</legend>
                <Specimen
                  variant="choice"
                  size="sm"
                  label="Desktop"
                  extra={{ "aria-pressed": "false" }}
                />
                <Specimen
                  variant="choice"
                  size="sm"
                  label="Phone"
                  extra={{ "aria-pressed": "true" }}
                />
              </fieldset>
            </Section>
            <Section title="Pressed, as a toggle (the portals' Seat together)">
              <div
                class="flex flex-wrap items-center gap-2"
                style={
                  {
                    "--pill-ground": "color-mix(in oklab, var(--ui-surface) 30%, transparent)",
                    "--pill-sm-height": "1.75rem",
                    ...BRAND[theme],
                  } as JSX.CSSProperties
                }
              >
                <Specimen
                  variant="toggle"
                  size="sm"
                  label="Seat 2 together"
                  extra={{ "aria-pressed": "false" }}
                />
                <Specimen
                  variant="toggle"
                  size="sm"
                  label="Seat 2 together"
                  extra={{ "aria-pressed": "true" }}
                />
              </div>
            </Section>
            <Section title="Chosen, as a radio group">
              <div class="flex flex-wrap items-center gap-2" role="radiogroup" aria-label="Picture">
                <Specimen
                  variant="choice"
                  size="swatch"
                  label="Picture 1"
                  extra={{ role: "radio", "aria-checked": "true" }}
                />
                <Specimen
                  variant="choice"
                  size="swatch"
                  label="Picture 2"
                  extra={{ role: "radio", "aria-checked": "false" }}
                />
                <Specimen
                  variant="choice"
                  size="md"
                  label="Sage"
                  extra={{ role: "radio", "aria-checked": "false" }}
                />
                <Specimen
                  variant="choice"
                  size="md"
                  label="Ivory"
                  extra={{ role: "radio", "aria-checked": "true" }}
                />
              </div>
            </Section>
            <Section title="Chosen while locked">
              <div class="flex flex-col gap-3">
                <For
                  each={
                    [
                      { name: "Unchosen", chosen: undefined, locked: false },
                      { name: "Chosen", chosen: "attending", locked: false },
                      { name: "Chosen while locked", chosen: "attending", locked: true },
                    ] as const
                  }
                >
                  {(row) => (
                    <fieldset class="flex flex-col gap-1.5">
                      <legend class="text-ui-xs text-ui-ink-secondary">{row.name}</legend>
                      <div class="flex gap-2">
                        <For each={["attending", "declined"] as const}>
                          {(answer) => (
                            <Specimen
                              variant="choice"
                              size="md"
                              label={answer === "attending" ? "Attending" : "Not attending"}
                              ariaDisabled={row.locked}
                              class="min-h-11 flex-1"
                              extra={{ "aria-pressed": row.chosen === answer ? "true" : "false" }}
                            />
                          )}
                        </For>
                      </div>
                    </fieldset>
                  )}
                </For>
              </div>
            </Section>
          </>
        )}
      </Panels>
    </Gallery>
  ),
};

const LADDERS = ["desk", "touch"] as const;
type Ladder = (typeof LADDERS)[number];

const LADDER = {
  desk: {
    "--dur-fast": "90ms",
    "--dur-base": "150ms",
    "--ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
    "--ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  },
  touch: {
    "--dur-fast": "120ms",
    "--dur-base": "200ms",
    "--ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
    "--ease-in-out": "cubic-bezier(0.65, 0, 0.35, 1)",
  },
} satisfies Readonly<Record<Ladder, JSX.CSSProperties>>;

interface PressArgs extends StoryArgs {
  cireTheme: ThemeChoice;
  ladder: Ladder;
}

const pressArgs: PressArgs = { cireTheme: "both", ladder: "desk" };
const pressControls = {
  ...themeControl,
  ladder: { kind: "select" as const, options: LADDERS },
};

function ScaleReadout(props: { of: () => HTMLElement | undefined }) {
  const [revision, setRevision] = createSignal(0);
  const EVENTS = [
    "pointerdown",
    "pointerup",
    "pointercancel",
    "keydown",
    "keyup",
    "blur",
    "transitionend",
    "transitioncancel",
  ] as const;
  onSettled(() => {
    const el = props.of();
    if (!el) return;
    const bump = () => setRevision((n) => n + 1);
    for (const name of EVENTS) el.addEventListener(name, bump);
    return () => {
      for (const name of EVENTS) el.removeEventListener(name, bump);
    };
  });
  return <Readout of={props.of} property="scale" revision={revision} />;
}

function PressSpecimen(props: {
  variant: ButtonVariant;
  label?: string;
  disabled?: boolean;
  ariaDisabled?: boolean;
  ariaBusy?: boolean;
  held?: boolean;
  extra?: { role?: "radio"; "aria-pressed"?: "true" | "false"; "aria-checked"?: "true" | "false" };
}) {
  let el: HTMLButtonElement | undefined;
  return (
    <div class="flex flex-col items-start gap-1.5">
      <Specimen
        variant={props.variant}
        size="md"
        label={props.label}
        disabled={props.disabled}
        ariaDisabled={props.ariaDisabled}
        ariaBusy={props.ariaBusy}
        class={props.held ? "scale-97" : undefined}
        extra={props.extra}
        ref={(node) => {
          el = node;
        }}
      />
      <Caption
        name={<Mono muted>{props.variant}</Mono>}
        value={
          <>
            scale <ScaleReadout of={() => el} />
          </>
        }
      />
    </div>
  );
}

function PressPanels(props: { args: PressArgs; children: () => JSX.Element }) {
  return (
    <Panels theme={props.args.cireTheme}>
      {() => (
        <div class="flex flex-col gap-5" style={LADDER[props.args.ladder]}>
          {props.children()}
        </div>
      )}
    </Panels>
  );
}

/** Every variant at rest, live: press each by mouse, Space or Enter. */
export const Press: Story<PressArgs> = {
  name: "Press — at rest",
  args: pressArgs,
  controls: pressControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — press"
      intro={
        <>
          Hold the mouse down on a button, or Tab to one and hold Space or Enter: it scales to 0.97
          on <Mono>--dur-fast</Mono> and <Mono>--ease-out</Mono>, and eases back the same way when
          let go. <Mono>ladder</Mono> picks the desk step (90ms, a fine pointer) or the touch step
          (120ms). Each caption reads the button's computed <Mono>scale</Mono> as you press it.
        </>
      }
    >
      <PressPanels args={args}>
        {() => (
          <For each={GROUPS}>
            {(group) => (
              <div class="flex flex-col gap-2">
                <h2 class="text-ui-sm text-ui-ink font-semibold">{group.name}</h2>
                <div class="flex flex-wrap items-start gap-4">
                  <For each={group.variants}>
                    {(variant) => <PressSpecimen variant={variant} />}
                  </For>
                </div>
              </div>
            )}
          </For>
        )}
      </PressPanels>
    </Gallery>
  ),
};

/** Every variant held, beside itself at rest, so the end state can be judged without a pointer. */
export const Pressed: Story<PressArgs> = {
  name: "Press — held",
  args: pressArgs,
  controls: pressControls,
  render: (args) => (
    <Gallery
      title="cire/ui Button — held"
      intro={
        <>
          Each variant at rest, then held at the press's 0.97, drawn without a pointer. A chosen{" "}
          <Mono>choice</Mono> and <Mono>glass</Mono> press the same, on the fast step, while their
          colours keep the choosing step. A wide <Mono>tile</Mono> comes in by about 1.5% a side.
        </>
      }
    >
      <PressPanels args={args}>
        {() => (
          <div class="flex flex-wrap items-start gap-x-10 gap-y-5">
            <For each={VARIANTS}>
              {(variant) => (
                <div class="flex items-start gap-3">
                  <PressSpecimen variant={variant} />
                  <PressSpecimen variant={variant} held />
                </div>
              )}
            </For>
            <For each={["choice", "glass"] as const}>
              {(variant) => (
                <div class="flex items-start gap-3">
                  <PressSpecimen
                    variant={variant}
                    label="Chosen"
                    extra={{ "aria-pressed": "true" }}
                  />
                  <PressSpecimen
                    variant={variant}
                    label="Chosen"
                    extra={{ "aria-pressed": "true" }}
                    held
                  />
                </div>
              )}
            </For>
          </div>
        )}
      </PressPanels>
    </Gallery>
  ),
};

function NoPress(props: {
  args: PressArgs;
  title: string;
  intro: JSX.Element;
  state: "disabled" | "ariaDisabled" | "ariaBusy";
}) {
  return (
    <Gallery title={props.title} intro={props.intro}>
      <PressPanels args={props.args}>
        {() => (
          <div class="flex flex-wrap items-start gap-4">
            <For each={["primary", "outline", "quiet", "danger", "tile", "link"] as const}>
              {(variant) => (
                <PressSpecimen
                  variant={variant}
                  disabled={props.state === "disabled"}
                  ariaDisabled={props.state === "ariaDisabled"}
                  ariaBusy={props.state === "ariaBusy"}
                />
              )}
            </For>
          </div>
        )}
      </PressPanels>
    </Gallery>
  );
}

/** `disabled`: no pointer, no focus, no press. */
export const PressDisabled: Story<PressArgs> = {
  name: "Press — disabled",
  args: pressArgs,
  controls: pressControls,
  render: (args) => (
    <NoPress
      args={args}
      state="disabled"
      title="cire/ui Button — disabled does not press"
      intro={
        <>
          A <Mono>disabled</Mono> button takes no pointer and leaves the tab order, so nothing
          reaches it; the press rule refuses it as well, for a caller that lets the pointer through.
          Each caption stays at <Mono>none</Mono>.
        </>
      }
    />
  ),
};

/** `aria-disabled`: keeps its tab stop, swallows the click, and does not press. */
export const PressAriaDisabled: Story<PressArgs> = {
  name: "Press — aria-disabled",
  args: pressArgs,
  controls: pressControls,
  render: (args) => (
    <NoPress
      args={args}
      state="ariaDisabled"
      title="cire/ui Button — aria-disabled does not press"
      intro={
        <>
          An <Mono>aria-disabled</Mono> button keeps its tab stop and swallows the click. Hold the
          mouse, or Tab to it and hold Space or Enter: it does not scale, and each caption stays at{" "}
          <Mono>none</Mono>.
        </>
      }
    />
  ),
};

/** `aria-busy`: something it started is under way, so it does not press. */
export const PressBusy: Story<PressArgs> = {
  name: "Press — busy",
  args: pressArgs,
  controls: pressControls,
  render: (args) => (
    <NoPress
      args={args}
      state="ariaBusy"
      title="cire/ui Button — busy does not press"
      intro={
        <>
          A call site marks a button busy with <Mono>aria-busy</Mono> while what it started is under
          way. It keeps focus, so Space still reaches it; it does not scale by mouse, Space or
          Enter, and each caption stays at <Mono>none</Mono>.
        </>
      }
    />
  ),
};

/** Under `prefers-reduced-motion: reduce` nothing presses; the caption says which the browser reports. */
export const PressReducedMotion: Story<PressArgs> = {
  name: "Press — reduced motion",
  args: pressArgs,
  controls: pressControls,
  render: (args) => {
    const query = matchMedia("(prefers-reduced-motion: reduce)");
    const [reduced, setReduced] = createSignal(query.matches);
    const update = () => setReduced(query.matches);
    query.addEventListener("change", update);
    onCleanup(() => query.removeEventListener("change", update));
    return (
      <Gallery
        title="cire/ui Button — reduced motion"
        intro={
          <>
            With the system's reduce-motion setting on, or Chrome DevTools' Rendering panel
            emulating <Mono>prefers-reduced-motion: reduce</Mono>, no button scales: the press sits
            behind <Mono>motion-safe:</Mono>, since the apps' reduced-motion switch zeroes durations
            and would still let the scale land at once. The colours still change. This browser
            reports <Mono>{reduced() ? "reduce" : "no-preference"}</Mono>.
          </>
        }
      >
        <PressPanels args={args}>
          {() => (
            <div class="flex flex-wrap items-start gap-4">
              <For each={["primary", "outline", "quiet", "tile", "link"] as const}>
                {(variant) => <PressSpecimen variant={variant} />}
              </For>
            </div>
          )}
        </PressPanels>
      </Gallery>
    );
  },
};

function RoundSpecimen(props: {
  size: ButtonSize;
  name: string;
  glyph: string;
  disabled?: boolean;
}) {
  let el: HTMLButtonElement | undefined;
  return (
    <div class="flex flex-col items-start gap-2">
      <Button
        variant="round"
        size={props.size}
        aria-label={props.name}
        disabled={props.disabled}
        ref={(node) => {
          el = node;
        }}
      >
        <span aria-hidden="true">{props.glyph}</span>
      </Button>
      <Caption
        name={<Mono>{props.size}</Mono>}
        value={
          <>
            <Readout of={() => el} property="width" /> × <Readout of={() => el} property="height" />{" "}
            · fill <Readout of={() => el} property="background-color" />
          </>
        }
      />
    </div>
  );
}

/**
 * `round`: a glyph on an opaque disc, 28px (`sm`), 32px (`md`), 44px
 * (`lg`, the guest event sheet's close ×) or `touch`, 32px and a fixed 44px in a
 * narrow window or under a finger (a vendor's photos). Disabled at every size; hover and focus by hand at
 * every size, since a static story holds neither (`round.browser.test.tsx`
 * reads both).
 */
export const Round: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button — round"
      intro={
        <>
          The surface fill with no edge, a muted glyph that brightens to the body ink under the
          pointer, and the pill step at every size. Point at each size to see its hover, and tab to
          it to see its focus ring, drawn on the disc itself: a static story holds neither. The lab
          draws the platform font, so judge the × in the app.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {() => (
          <>
            <Section title="Sizes">
              <div class="flex flex-wrap items-end gap-6">
                <RoundSpecimen size="sm" name="Information" glyph="i" />
                <RoundSpecimen size="md" name="More" glyph="…" />
                <RoundSpecimen size="lg" name="Close" glyph="×" />
                <RoundSpecimen size="touch" name="Next" glyph="›" />
              </div>
            </Section>
            <Section title="Disabled">
              <div class="flex flex-wrap items-end gap-6">
                <RoundSpecimen size="sm" name="Information, disabled" glyph="i" disabled />
                <RoundSpecimen size="md" name="More, disabled" glyph="…" disabled />
                <RoundSpecimen size="lg" name="Close, disabled" glyph="×" disabled />
                <RoundSpecimen size="touch" name="Next, disabled" glyph="›" disabled />
              </div>
            </Section>
          </>
        )}
      </Panels>
    </Gallery>
  ),
};

function verdict(el: Element | undefined): string {
  const width = Number.parseFloat(computed(el, "width"));
  const height = Number.parseFloat(computed(el, "height"));
  const radius = Number.parseFloat(computed(el, "border-top-left-radius"));
  if (![width, height, radius].every(Number.isFinite) || width === 0) return "unmeasured";
  if (radius >= Math.min(width, height) / 2) {
    return Math.abs(width - height) < 0.5 ? "a circle" : "a pill";
  }
  return radius === 0 ? "square" : `a ${radius}px corner`;
}

function Measured(props: {
  variant: ButtonVariant;
  size: ButtonSize;
  note: string;
  class?: string;
}) {
  let el: HTMLButtonElement | undefined;
  const [drawn, setDrawn] = createSignal("unmeasured");
  createEffect(themeVersion, () => {
    setDrawn(verdict(el));
  });
  return (
    <div class="flex flex-col items-start gap-2">
      <Specimen
        variant={props.variant}
        size={props.size}
        class={props.class}
        ref={(node) => {
          el = node;
        }}
      />
      <Caption
        name={
          <Mono>
            {props.variant} · {props.size}
            {props.class ? ` · class="${props.class}"` : ""}
          </Mono>
        }
        value={
          <>
            <Readout of={() => el} property="width" /> × <Readout of={() => el} property="height" />{" "}
            · corner <Readout of={() => el} property="border-top-left-radius" /> · {drawn()}
          </>
        }
      />
      <p class="text-ui-xs leading-ui-snug text-ui-ink-secondary max-w-64">{props.note}</p>
    </div>
  );
}

/**
 * The shape claims, measured from the painted button rather than read from its
 * classes: happy-dom computes no layout, so this story is where they are
 * checked.
 */
export const Corners: Story<ThemeArgs> = {
  args: { cireTheme: "both" },
  controls: themeControl,
  render: (args) => (
    <Gallery
      title="cire/ui Button — corners"
      intro={
        <>
          Each caption is the computed width, height and top-left corner of the button above it. The
          pill is the <Mono>control</Mono> role at 999px, so a 28px-square <Mono>icon</Mono> button
          is a circle. The last specimen passes a plain <Mono>rounded-none</Mono>: every default
          corner is a <Mono>base:</Mono> one, so the caller's wins.
        </>
      }
    >
      <Panels theme={args.cireTheme}>
        {() => (
          <div class="grid grid-cols-[repeat(auto-fill,minmax(14rem,1fr))] gap-6">
            <Measured variant="primary" size="md" note="An action: the control role, a pill." />
            <Measured
              variant="outline"
              size="icon"
              note="A boxed glyph: 28px square, so a circle."
            />
            <Measured variant="quiet" size="icon" note="The same circle on a hairline border." />
            <Measured variant="tile" size="md" note="A block: the field role, 14px." />
            <Measured variant="field" size="md" note="Holds a value: the field role, 14px." />
            <Measured
              variant="choice"
              size="swatch"
              note="Frames a picture: the field role whatever the variant."
            />
            <Measured
              variant="round"
              size="swatch"
              note="A round button: the pill step at every size, swatch included."
            />
            <Measured
              variant="chip"
              size="md"
              class="rounded-none"
              note="A caller's plain corner beats the variant's."
            />
          </div>
        )}
      </Panels>
      <Section title="What to look at">
        <Rule>
          Every action is a pill and every label sits at normal tracking in a medium weight. The{" "}
          <Mono>icon</Mono> captions read 28px × 28px and a circle. Nothing here is uppercase.
        </Rule>
      </Section>
    </Gallery>
  ),
};

interface PlaygroundArgs extends StoryArgs {
  label: string;
  variant: ButtonVariant;
  size: ButtonSize;
  disabled: boolean;
  cireTheme: CireTheme;
}

/** One button with live args. */
export const Playground: Story<PlaygroundArgs> = {
  args: {
    label: "Save changes",
    variant: "primary",
    size: "md",
    disabled: false,
    cireTheme: "dark",
  },
  controls: {
    variant: { kind: "select", options: VARIANTS },
    size: { kind: "select", options: SIZES },
    cireTheme: { kind: "select", options: ["dark", "light"] },
  },
  render: (args) => (
    <CirePanel theme={args.cireTheme}>
      <div class="flex items-center justify-center p-6">
        <Specimen
          variant={args.variant}
          size={args.size}
          label={args.label}
          disabled={args.disabled}
        />
      </div>
    </CirePanel>
  ),
};

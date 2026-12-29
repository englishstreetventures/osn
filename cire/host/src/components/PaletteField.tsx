import {
  DEFAULT_PRESET,
  derivePalette,
  headingSizeCss,
  PALETTE_PRESET_KEYS,
  PALETTE_PRESETS,
  type PaletteAdjustment,
  paletteContrastWarnings,
  type PalettePresetKey,
  type PaletteSeeds,
  paletteAdjustments,
  resolveSeeds,
  typographyVar,
} from "@cire/theme";
import Button from "@cire/ui/button";
import { GLASS_WORD } from "@cire/ui/lib/glass";
import { Notice } from "@shared/ui/ui/notice";
import { createMemo, For, Show } from "solid-js";

import ColorPicker from "./ColorPicker";

/** The organiser's scheme: a preset they started from, plus any seeds they changed. */
export interface PaletteState {
  preset: PalettePresetKey | null;
  seeds: Partial<Record<keyof PaletteSeeds, string | null>>;
}

const ROLES: { key: keyof PaletteSeeds; label: string; hint: string }[] = [
  { key: "ground", label: "Ground", hint: "The background behind everything." },
  { key: "card", label: "Card", hint: "Event cards, panels and pop-ups." },
  { key: "ink", label: "Ink", hint: "Headings and body text." },
  { key: "gilt", label: "Gilt", hint: "Buttons, links and fine rules." },
  { key: "bloom", label: "Bloom", hint: "Small flourishes and markers." },
];

const PRESET_LABELS = {
  evergreen: "Evergreen",
  jewel: "Jewel",
  fog: "Fog",
  chapel: "Chapel",
  garden: "Garden",
} satisfies Record<PalettePresetKey, string>;

/**
 * The seeds a scheme currently resolves to — the organiser's picks over their
 * preset. Delegates to `@cire/theme` so the builder and the guest site cannot
 * disagree about what a half-filled scheme means.
 */
export function resolvedSeeds(state: PaletteState): PaletteSeeds {
  return resolveSeeds(state.seeds, state.preset);
}

/**
 * The colour scheme editor — five colours for the whole invite.
 *
 * This replaced eight per-section pickers (an accent and a background for each
 * of hero / story / welcome / events). Eight independent colours asked the
 * organiser to hand-build cohesion and still left most of the page — the
 * background, borders, text, the hero gradient — beyond their reach. Here they
 * pick a scheme, optionally nudge a colour or two, and `derivePalette` produces
 * the rest, contrast included.
 */
export default function PaletteField(props: {
  value: PaletteState;
  onChange: (next: PaletteState) => void;
  /** The derived token map, when the parent already owns it. The invite
   *  builder derives once per drag frame and shares (without this the
   *  same five seeds were derived 2–3× per pointermove across the
   *  builder/field boundary); a standalone mount derives internally. */
  tokens?: Record<string, string>;
  /** The contrast-adjustment list, same sharing contract as `tokens`. */
  adjustments?: PaletteAdjustment[];
}) {
  const base = () => PALETTE_PRESETS[props.value.preset ?? DEFAULT_PRESET];
  const seeds = createMemo(() => resolvedSeeds(props.value));
  const internalTokens = createMemo(() => (props.tokens ? undefined : derivePalette(seeds())));
  const tokens = () => props.tokens ?? internalTokens()!;
  const internalAdjusted = createMemo(() =>
    props.adjustments ? undefined : paletteAdjustments(seeds()),
  );
  const adjusted = () => props.adjustments ?? internalAdjusted()!;
  const warnings = createMemo(() => paletteContrastWarnings(tokens()), {
    equals: (a, b) =>
      a.length === b.length && a.every((w, i) => w.id === b[i]!.id && w.ratio === b[i]!.ratio),
  });

  const choosePreset = (key: PalettePresetKey) => props.onChange({ preset: key, seeds: {} });

  const setSeed = (key: keyof PaletteSeeds, value: string | null) =>
    props.onChange({ ...props.value, seeds: { ...props.value.seeds, [key]: value } });

  return (
    <div class="flex flex-col gap-5">
      <div class="flex flex-col gap-2">
        <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">Scheme</span>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: its border and padding would change the layout; this only names the buttons as a set */}
        <div class="flex flex-wrap gap-2" role="group" aria-label="Colour scheme">
          <For each={PALETTE_PRESET_KEYS}>
            {(key) => {
              const preset = PALETTE_PRESETS[key];
              const selected = () => (props.value.preset ?? DEFAULT_PRESET) === key;
              return (
                <Button
                  variant="glass"
                  type="button"
                  aria-pressed={selected() ? "true" : "false"}
                  aria-label={PRESET_LABELS[key]}
                  onClick={() => choosePreset(key)}
                  class="flex items-center @max-[20rem]/frame:flex-wrap"
                >
                  <span class="flex" aria-hidden="true">
                    <For each={[preset.ground, preset.card, preset.ink, preset.gilt, preset.bloom]}>
                      {(colour) => (
                        <span
                          class="border-border first:rounded-l-hair last:rounded-r-hair h-5 w-3 border-y first:border-l last:border-r"
                          style={{ "background-color": colour }}
                        />
                      )}
                    </For>
                  </span>
                  <span class={GLASS_WORD} data-label={PRESET_LABELS[key]}>
                    {PRESET_LABELS[key]}
                  </span>
                </Button>
              );
            }}
          </For>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
          Colours
        </span>
        <p class="font-body text-text-muted text-ui-sm">
          Five colours build the whole invite — every border, button and pop-up follows them. Change
          one and the rest adjust around it.
        </p>
        <div class="flex flex-wrap gap-5">
          <For each={ROLES}>
            {(role) => (
              <ColorPicker
                label={role.label}
                hint={role.hint}
                value={props.value.seeds[role.key] ?? null}
                fallback={base()[role.key]}
                onChange={(v) => setSeed(role.key, v)}
              />
            )}
          </For>
        </div>
      </div>

      <div class="flex flex-col gap-2">
        <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
          Live preview
        </span>
        <figure
          aria-label="Colour scheme preview"
          class="border-border overflow-hidden rounded-sm border"
          style={{ ...tokens(), "background-color": "var(--color-bg)" }}
        >
          <div
            class="flex flex-col gap-3 p-4 [font-weight:var(--invite-body-weight,400)] [font-style:var(--invite-body-style,normal)]"
            style={{ "font-family": "var(--font-body)" }}
          >
            <span
              class="text-ui-xs tracking-ui-widest uppercase"
              style={{ color: "var(--color-gold)" }}
            >
              Celebrate with us
            </span>
            <span
              class="leading-none"
              style={{
                color: "var(--color-text)",
                "font-family": "var(--font-display)",
                "font-size": headingSizeCss("1.5rem"),
                "font-weight": typographyVar("headingWeight"),
                "font-style": typographyVar("headingStyle"),
              }}
            >
              Your Events
            </span>
            <div
              class="rounded-ui-lg flex flex-col gap-2 border p-3"
              style={{
                "background-color": "var(--color-surface)",
                "border-color": "var(--color-border)",
              }}
            >
              <span class="text-ui-sm" style={{ color: "var(--color-text)" }}>
                Ceremony
              </span>
              <span class="text-ui-xs" style={{ color: "var(--color-text-muted)" }}>
                Saturday, 4pm · St Mary's
              </span>
              <div class="flex gap-2 @max-[20rem]/frame:flex-wrap">
                <span
                  class="text-ui-xs rounded-ui-control px-3 py-1"
                  style={{ "background-color": "var(--color-gold)", color: "var(--color-on-gold)" }}
                >
                  Respond
                </span>
                <span
                  class="text-ui-xs rounded-ui-control border px-3 py-1"
                  style={{ "border-color": "var(--color-gold)", color: "var(--color-gold)" }}
                >
                  Event details
                </span>
                <span
                  class="h-2 w-2 self-center rounded-full"
                  style={{ "background-color": "var(--color-bloom)" }}
                  aria-hidden="true"
                />
              </div>
            </div>
          </div>
        </figure>
      </div>

      <Show when={adjusted().length > 0}>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
        <div role="status">
          <Notice size="sm" tone="accent">
            Adjusted to stay readable:{" "}
            {adjusted()
              .map((a) => ROLES.find((r) => r.key === a.token)?.label.toLowerCase() ?? a.token)
              .join(", ")}
            . Your invite keeps the colours you picked; these were shifted just enough for the text
            to stay legible.
          </Notice>
        </div>
      </Show>

      {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result */}
      <div role="status">
        <Show when={warnings().length > 0}>
          <Notice size="sm" tone="warn">
            <div class="flex flex-col gap-1">
              <span>Some colours are hard to read</span>
              <ul class="flex flex-col gap-0.5">
                <For each={warnings()} keyed={false}>
                  {(warning) => (
                    <li>
                      {warning().message}{" "}
                      <span class="tabular-nums" aria-hidden="true">
                        ({warning().ratio}:1, needs {warning().required}:1)
                      </span>
                    </li>
                  )}
                </For>
              </ul>
              <span>
                Guests can still read the rest of the invite — try moving your card colour closer to
                the page, or picking a lighter or darker accent.
              </span>
            </div>
          </Notice>
        </Show>
      </div>
    </div>
  );
}

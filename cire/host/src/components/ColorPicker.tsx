import { oklchToRgb, parseColor as parseAnyColor } from "@cire/theme";
import Button from "@cire/ui/button";
import { ColorArea } from "@kobalte/core/color-area";
import { ColorSlider } from "@kobalte/core/color-slider";
import { ColorSwatch } from "@kobalte/core/color-swatch";
import { type Color, parseColor } from "@kobalte/core/colors";
import { Popover } from "@kobalte/core/popover";
import { Input } from "@shared/ui/ui/input";
import { createEffect, createSignal, createUniqueId, Show } from "solid-js";

const DEFAULT_HEX = "#d4af37";

const COMPLETE_HEX = /^#?[0-9a-fA-F]{6}$/;

const PARTIAL_HEX = /^#?[0-9a-fA-F]{0,6}$/;

function toHexString(value: string): string | null {
  const parsed = parseAnyColor(value);
  if (!parsed) return null;
  const { r, g, b } = oklchToRgb(parsed);
  const byte = (n: number) =>
    Math.round(n * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`;
}

function tryParse(value: string): Color | null {
  const hex = toHexString(value);
  try {
    return parseColor(hex ?? value);
  } catch {
    return null;
  }
}

function toHex(color: Color): string {
  return color.toString("hex");
}

function resolveColor(value: string | null, fallback?: string): Color {
  const parsed = value ? tryParse(value) : null;
  if (parsed) return parsed;
  const fromFallback = fallback ? tryParse(fallback) : null;
  return fromFallback ?? parseColor(DEFAULT_HEX);
}

/**
 * An accessible popover colour picker that round-trips to a nullable hex value.
 *
 * `null` ⇒ the built-in default (the trigger reads "Default" and a "Use default"
 * action clears it). The contract is identical to the old native `<input
 * type="color">`: `onChange` emits a `#rrggbb` string (or `null`), so the live
 * `ThemePreview` and the server-side colour allow-list keep working unchanged.
 *
 * Inside the popover: a 2D saturation/brightness `ColorArea` + a `hue`
 * `ColorSlider` for visual picking, and a clearly-labelled "Hex" field
 * front-and-centre so typing/pasting a hex code is obvious. All three share one
 * HSB `Color` signal, so visual picking and the hex field stay in sync. We only
 * emit upstream once we hold a full, valid colour — partial hex never escapes.
 *
 * The hex field is a plain `<input>`, deliberately NOT Kobalte's `ColorField`.
 * `ColorField` runs its own blur handler — composed with `composeEventHandlers`,
 * which calls every handler unconditionally, so it cannot be pre-empted or
 * prevented — that parses whatever is in the field and writes the expansion
 * back. Three digits into "#d4af37" that turns the organiser's half-typed entry
 * into "#DD44AA" and commits it the moment focus leaves the field (clicking the
 * area, the next picker, or anywhere outside the popover), which reads exactly
 * as the picker completing a colour by itself. Owning the input means owning
 * that rule: see `onHexBlur`.
 */
export default function ColorPicker(props: {
  label: string;
  value: string | null;
  onChange: (v: string | null) => void;
  /**
   * What this field resolves to when it is null — shown in the swatch so
   * "Default" is a colour the organiser can see, not a guess. The scheme editor
   * passes the seed's value in the chosen preset.
   */
  fallback?: string;
  /** Optional one-line description of the role, under the label. */
  hint?: string;
}) {
  const [color, setColor] = createSignal<Color>(
    resolveColor(props.value, props.fallback).toFormat("hsb"),
  );

  const [hexText, setHexText] = createSignal(toHex(color()));
  const hexId = createUniqueId();
  const hexNoteId = createUniqueId();
  const [discarded, setDiscarded] = createSignal<string | null>(null);

  createEffect(
    () => {
      const incoming = toHex(resolveColor(props.value, props.fallback));
      return incoming !== toHex(color()) ? incoming : null;
    },
    (incoming) => {
      if (incoming === null) return;
      setColor(resolveColor(props.value, props.fallback).toFormat("hsb"));
      setHexText(incoming);
    },
  );

  const commitColor = (next: Color) => {
    const hsb = next.toFormat("hsb");
    setColor(hsb);
    setHexText(toHex(hsb));
    props.onChange(toHex(hsb));
  };

  const onHexInput = (el: HTMLInputElement) => {
    const raw = el.value;
    if (!PARTIAL_HEX.test(raw)) {
      el.value = hexText();
      return;
    }
    setHexText(raw);
    setDiscarded(null);
    if (!COMPLETE_HEX.test(raw)) return;
    const parsed = tryParse(raw.startsWith("#") ? raw : `#${raw}`);
    if (parsed) {
      setColor(parsed.toFormat("hsb"));
      props.onChange(toHex(parsed));
    }
  };

  const onHexBlur = () => {
    const kept = toHex(color());
    setDiscarded(COMPLETE_HEX.test(hexText()) ? null : kept);
    setHexText(kept);
  };

  const display = () => resolveColor(props.value, props.fallback);

  return (
    <div class="flex flex-col items-start gap-1.5">
      <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">
        {props.label}
      </span>
      <Show when={props.hint}>
        <span class="font-body text-text-muted text-ui-xs -mt-1 italic">{props.hint}</span>
      </Show>
      <div class="flex items-center gap-2">
        <Popover gutter={8} placement="bottom-start">
          <Popover.Trigger
            aria-label={`${props.label} colour`}
            class="border-border bg-bg hover:border-gold focus-visible:border-gold focus-visible:ring-gold/40 rounded-ui-field flex items-center gap-2 border px-2 py-1.5 transition duration-(--dur-fast) ease-(--ease-out) outline-none focus-visible:ring-2"
          >
            <ColorSwatch
              value={display()}
              class="border-border rounded-hair h-5 w-5 shrink-0 border"
            />
            <Show
              when={props.value}
              fallback={<span class="font-body text-text-muted text-ui-sm italic">Default</span>}
            >
              <span class="font-body text-text text-ui-sm tracking-ui-wide uppercase tabular-nums">
                {toHex(display())}
              </span>
            </Show>
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Content class="border-border bg-surface-raised menu-pop z-50 flex w-56 flex-col gap-3 rounded-md border p-3 shadow-(--elev-2) outline-none">
              <ColorArea
                colorSpace="hsb"
                xChannel="saturation"
                yChannel="brightness"
                value={color()}
                onChange={commitColor}
                class="relative"
              >
                <ColorArea.Background class="relative h-32 w-full rounded-sm">
                  <ColorArea.Thumb class="h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40 outline-none">
                    <ColorArea.HiddenInputX aria-label={`${props.label} saturation`} />
                    <ColorArea.HiddenInputY aria-label={`${props.label} brightness`} />
                  </ColorArea.Thumb>
                </ColorArea.Background>
              </ColorArea>

              <ColorSlider
                channel="hue"
                colorSpace="hsb"
                value={color()}
                onChange={commitColor}
                class="flex flex-col"
              >
                <ColorSlider.Track class="relative h-3 w-full rounded-full">
                  <ColorSlider.Thumb class="top-1/2 h-4 w-4 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40 outline-none">
                    <ColorSlider.Input aria-label={`${props.label} hue`} />
                  </ColorSlider.Thumb>
                </ColorSlider.Track>
              </ColorSlider>

              <div class="flex flex-col gap-1">
                <label
                  for={hexId}
                  class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
                >
                  Hex
                </label>
                <Input
                  size="form-compact"
                  id={hexId}
                  value={hexText()}
                  onInput={(e) => onHexInput(e.currentTarget)}
                  onBlur={onHexBlur}
                  aria-invalid={discarded() ? "true" : undefined}
                  aria-describedby={discarded() ? hexNoteId : undefined}
                  autocomplete="off"
                  autocorrect="off"
                  spellcheck="false"
                  placeholder="#RRGGBB"
                  face="code"
                />
                <Show when={discarded()}>
                  {(kept) => (
                    // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<output>`: that element is form-associated, and this is a notice, not a form's result
                    <span id={hexNoteId} role="status" class="font-body text-text-muted text-ui-xs">
                      Needs 6 digits — kept {kept()}
                    </span>
                  )}
                </Show>
              </div>

              <Show when={props.value}>
                <Button
                  variant="subtle"
                  size="sm"
                  type="button"
                  onClick={() => props.onChange(null)}
                  class="self-start"
                >
                  Use default
                </Button>
              </Show>
            </Popover.Content>
          </Popover.Portal>
        </Popover>

        <Show when={props.value}>
          <Button variant="subtle" size="sm" type="button" onClick={() => props.onChange(null)}>
            Use default
          </Button>
        </Show>
      </div>
    </div>
  );
}

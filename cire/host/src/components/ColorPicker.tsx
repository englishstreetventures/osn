import { oklchToRgb, parseColor } from "@cire/theme";
import Button from "@cire/ui/button";
import { CONTROL_HEIGHT, controlClass } from "@shared/ui/ui/control";
import { Input } from "@shared/ui/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import type { SafeProps } from "@shared/ui/ui/props";
import {
  ColorPickerArea,
  ColorPickerAreaThumb,
  ColorPicker as ColorPickerRoot,
  ColorPickerSlider,
  ColorPickerSliderThumb,
  ColorPickerSwatch,
} from "@ui-sdk/solid/color-picker";
import { createEffect, createSignal, createUniqueId, Show, untrack } from "solid-js";

import { PANEL_FOCUS_RING } from "../lib/panel-ring";

const DEFAULT_HEX = "#D4AF37";

const COMPLETE_HEX = /^#?[0-9a-fA-F]{6}$/;

const PARTIAL_HEX = /^#?[0-9a-fA-F]{0,6}$/;

function toHex(value: string): string | null {
  const parsed = parseColor(value);
  if (!parsed) return null;
  const { r, g, b } = oklchToRgb(parsed);
  const byte = (n: number) =>
    Math.round(n * 255)
      .toString(16)
      .padStart(2, "0");
  return `#${byte(r)}${byte(g)}${byte(b)}`.toUpperCase();
}

function ColourTrigger(props: SafeProps<"button">) {
  return (
    <button
      type="button"
      {...props}
      class={`${CONTROL_HEIGHT.form} ${controlClass("form", "flex w-auto items-center gap-2 forced-colors:focus-visible:outline-2 forced-colors:focus-visible:outline-offset-2 forced-colors:focus-visible:outline-solid")}`}
    />
  );
}

function resolveHex(value: string | null, fallback?: string): string {
  return (value ? toHex(value) : null) ?? (fallback ? toHex(fallback) : null) ?? DEFAULT_HEX;
}

/**
 * An accessible popover colour picker that round-trips to a nullable hex value.
 *
 * `null` ⇒ the built-in default (the trigger reads "Default" and a "Use default"
 * action clears it). The contract is identical to the old native `<input
 * type="color">`: `onChange` emits a `#RRGGBB` string (or `null`), so the live
 * `ThemePreview` and the server-side colour allow-list keep working unchanged.
 *
 * Built on UI SDK's `ColorPicker` inside `@shared/ui`'s `Popover`: a saturation/brightness
 * area and a hue slider for visual picking, and a clearly-labelled "Hex" field
 * front-and-centre so typing/pasting a hex code is obvious. The picker holds the
 * resolved colour only; "Default" stays outside it. We only emit upstream once
 * we hold a full, valid colour — partial hex never escapes.
 *
 * The hex field is a plain `<input>`, deliberately NOT UI SDK's
 * `ColorPickerInput`, which reads any CSS colour on Enter or blur and puts the
 * field back otherwise. Three digits into "#d4af37" a reader of shorthand would
 * commit "#DD44AA", and a field that silently reverts says nothing. Owning the
 * input means owning that rule: see `onHexBlur`, which keeps the last full
 * colour and says so.
 *
 * @see wiki/decisions/ui-sdk-pilot.md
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
  /** The label names the picker without being drawn, beside a field that says what it is. */
  labelHidden?: boolean;
  /** The colour can be changed but not taken away. */
  required?: boolean;
}) {
  const initial = untrack(() => resolveHex(props.value, props.fallback));
  const [hex, setHex] = createSignal(initial);
  const [pickerValue, setPickerValue] = createSignal(initial);
  const [hexText, setHexText] = createSignal(initial);
  const labelId = createUniqueId();
  const hexId = createUniqueId();
  const hexNoteId = createUniqueId();
  const [discarded, setDiscarded] = createSignal<string | null>(null);

  createEffect(
    () => {
      const incoming = resolveHex(props.value, props.fallback);
      return incoming !== hex() ? incoming : null;
    },
    (incoming) => {
      if (incoming === null) return;
      setHex(incoming);
      setPickerValue(incoming);
      setHexText(incoming);
    },
  );

  const onPicked = (value: string) => {
    const next = value.toUpperCase();
    setPickerValue(value);
    setHex(next);
    setHexText(next);
    props.onChange(next);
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
    const next = `#${raw.replace("#", "")}`.toUpperCase();
    setHex(next);
    setPickerValue(next);
    props.onChange(next);
  };

  const onHexBlur = () => {
    const kept = hex();
    setDiscarded(COMPLETE_HEX.test(hexText()) ? null : kept);
    setHexText(kept);
  };

  const display = () => resolveHex(props.value, props.fallback);

  let root!: HTMLDivElement;

  return (
    <div ref={root} class="flex flex-col items-start gap-1.5">
      <span
        id={labelId}
        class={
          props.labelHidden
            ? "sr-only"
            : "font-body text-text-muted text-ui-xs tracking-ui-wider uppercase"
        }
      >
        {props.label}
      </span>
      <Show when={props.hint}>
        <span class="font-body text-text-muted text-ui-xs -mt-1 italic">{props.hint}</span>
      </Show>
      <ColorPickerRoot
        aria-labelledby={labelId}
        space="hsv"
        format="hex"
        value={pickerValue()}
        onValueChange={onPicked}
        class="flex items-center gap-2"
      >
        <Popover>
          <PopoverTrigger
            aria-label={`${props.label} colour`}
            render={(attrs) => <ColourTrigger {...attrs} />}
          >
            <ColorPickerSwatch class="border-border rounded-hair h-5 w-5 shrink-0 border bg-(--color-picker-color)" />
            <Show
              when={props.value}
              fallback={<span class="font-body text-text-muted text-ui-sm italic">Default</span>}
            >
              <span class="font-body text-text text-ui-sm tracking-ui-wide uppercase tabular-nums">
                {display()}
              </span>
            </Show>
          </PopoverTrigger>
          <PopoverContent
            side="bottom"
            align="start"
            flipAlign={false}
            sideOffset={8}
            initialFocus="auto"
            motion="menu-pop"
            variant="accent"
            padding="loose"
            container={root.closest("dialog")}
            class={`z-auto flex w-56 flex-col gap-3 ${PANEL_FOCUS_RING}`}
          >
            <ColorPickerArea class="relative h-32 w-full rounded-sm bg-(image:--color-area-background)">
              <ColorPickerAreaThumb
                aria-label={`${props.label} saturation and brightness`}
                class="h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40"
              />
            </ColorPickerArea>

            <ColorPickerSlider channel="hue" class="hue-track relative h-3 w-full rounded-full">
              <ColorPickerSliderThumb
                aria-label={`${props.label} hue`}
                class="top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white ring-1 ring-black/40"
              />
            </ColorPickerSlider>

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

            <Show when={props.value && !props.required}>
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
          </PopoverContent>
        </Popover>

        <Show when={props.value && !props.required}>
          <Button variant="subtle" size="sm" type="button" onClick={() => props.onChange(null)}>
            Use default
          </Button>
        </Show>
      </ColorPickerRoot>
    </div>
  );
}

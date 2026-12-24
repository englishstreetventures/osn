import type { SectionState } from "@cire/theme";
import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { Checkbox } from "@shared/ui/ui/checkbox";
import { Chip } from "@shared/ui/ui/chip";
import { Input } from "@shared/ui/ui/input";
import { Select } from "@shared/ui/ui/select";
import { Textarea } from "@shared/ui/ui/textarea";
import type { JSX } from "@solidjs/web";
import { createUniqueId, For, Show } from "solid-js";

import { EyeOff } from "../icons";

const LABEL_CLASS = "font-body text-text-muted text-ui-sm";

function CapCounter(props: { length: number; max: number; always?: boolean }) {
  const visible = () => (props.always ?? false) || props.length >= props.max * 0.7;
  return (
    <Show when={visible()}>
      <span
        class={[
          "font-body text-ui-xs tabular-nums",
          {
            "text-error": props.length >= props.max,
            "text-text-muted": props.length < props.max,
          },
        ]}
      >
        {props.length}/{props.max}
      </span>
    </Show>
  );
}

export function TextField(props: {
  label: string;
  placeholder: string;
  value: string;
  onInput: (v: string) => void;
  /** Server-side character cap (mirrors `InviteTextBody`) — enforced via
   *  `maxlength` and surfaced as a counter when the value nears it. */
  maxLength?: number;
}) {
  const id = createUniqueId();
  return (
    <div class="flex flex-col gap-1.5">
      <span class="flex items-baseline justify-between gap-2">
        <label for={id} class={LABEL_CLASS}>
          {props.label}
        </label>
        <Show when={props.maxLength}>
          <CapCounter length={props.value.length} max={props.maxLength!} />
        </Show>
      </span>
      <Input
        size="form"
        id={id}
        placeholder={props.placeholder}
        value={props.value}
        maxlength={props.maxLength}
        onInput={(e) => props.onInput(e.currentTarget.value)}
      />
    </div>
  );
}

export function TextAreaField(props: {
  label: string;
  placeholder: string;
  value: string;
  onInput: (v: string) => void;
  rows?: number;
  maxLength?: number;
  hint?: string;
}) {
  const id = createUniqueId();
  return (
    <div class="flex flex-col gap-1.5">
      <span class="flex items-baseline justify-between gap-2">
        <label for={id} class={LABEL_CLASS}>
          {props.label}
        </label>
        <Show when={props.maxLength}>
          <CapCounter length={props.value.length} max={props.maxLength!} always />
        </Show>
      </span>
      <Textarea
        id={id}
        rows={props.rows ?? 4}
        placeholder={props.placeholder}
        value={props.value}
        maxlength={props.maxLength}
        onInput={(e) => props.onInput(e.currentTarget.value)}
        resize="none"
      />
      <Show when={props.hint}>
        <span class="font-body text-text-muted text-ui-xs italic">{props.hint}</span>
      </Show>
    </div>
  );
}

/** A labelled dropdown over a closed option set (fonts, typography options). */
export function ChoiceField(props: {
  label: string;
  options: { value: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <label class="flex flex-col gap-1.5">
      <span class={LABEL_CLASS}>{props.label}</span>
      <Select
        size="form"
        value={props.value}
        onChange={(e) => props.onChange(e.currentTarget.value)}
      >
        <For each={props.options}>{(opt) => <option value={opt.value}>{opt.label}</option>}</For>
      </Select>
    </label>
  );
}

/**
 * A labelled range slider for a bounded integer hero-display setting (blur,
 * backdrop opacity/blur). Shows the live value readout next to the label and an
 * optional hint. The native `<input type="range">` is value-clamped to
 * [min,max] by the browser, and the server re-clamps on save. `valueText`
 * translates the raw number for assistive tech ("0 — sharp photo") — the
 * visual hint explains the scale, so the accessible value should too.
 */
export function SliderField(props: {
  label: string;
  hint?: string;
  min: number;
  max: number;
  value: number;
  onInput: (v: number) => void;
  valueText?: (v: number) => string;
}) {
  return (
    <label class="flex flex-col gap-1.5">
      <span class="flex items-baseline justify-between gap-2">
        <span class={LABEL_CLASS}>{props.label}</span>
        <span class="font-body text-gold-ink text-ui-xs tabular-nums">{props.value}</span>
      </span>
      <input
        type="range"
        aria-label={props.label}
        aria-valuetext={props.valueText?.(props.value)}
        min={props.min}
        max={props.max}
        step={1}
        value={props.value}
        onInput={(e) => props.onInput(Number(e.currentTarget.value))}
        class="accent-gold-mark h-1.5 w-full cursor-pointer"
      />
      <Show when={props.hint}>
        <span class="font-body text-text-muted text-ui-xs italic">{props.hint}</span>
      </Show>
    </label>
  );
}

/** The words for each state, as the section tabs and menu name them. */
export const SECTION_STATE_LABELS = {
  shown: "Shown",
  empty: "Hidden — empty",
  off: "Hidden — switched off",
} as const satisfies Record<SectionState, string>;

/** Whether guests will not see the section, for either reason. `undefined` is
 *  a section with no switch and no emptiness rule, which always shows. */
export function isHiddenState(state: SectionState | undefined): boolean {
  return state === "empty" || state === "off";
}

/** The eye-off mark beside a hidden section's label: on its glass tab, in the
 *  phone's pill and in its menu row. Drawn in the label's own ink
 *  (`currentColor`), and hidden from assistive tech: the accessible name
 *  already says the section is hidden, and why. The label keeps the idle ink,
 *  so it reads at 4.5:1; the icon is the cue that is not colour. Takes the
 *  glass tab's icon props, so it is the strip's icon too. */
export function HiddenSectionIcon(props: { class?: string; strokeWidth?: number }) {
  return (
    <EyeOff
      data-hidden-icon
      aria-hidden="true"
      strokeWidth={props.strokeWidth ?? 1.75}
      class={props.class ?? "size-3.5 shrink-0"}
    />
  );
}

/**
 * What a switchable section's card needs: its state, the switch and its
 * setter, and the words for why a hidden section is hidden.
 */
interface SectionVisibility {
  state: SectionState;
  visible: boolean;
  onChange: (visible: boolean) => void;
  /** What would give an empty section content, e.g. "a title, a subtitle or an
   *  image" — named in the line shown while it is switched on but empty. */
  emptyHint: string;
  /** Replaces the default switched-off line, for a section whose content is
   *  also read elsewhere on the invite (the hero's title and photo). */
  offNote?: string;
}

const DEFAULT_OFF_NOTE =
  "Switched off. Guests won't see this section on the invite; everything in it is kept for when you switch it back on. Switching off hides the section — it does not make its photo private.";

function VisibilityReason(props: { visibility: SectionVisibility }) {
  return (
    <Show when={props.visibility.state !== "shown"}>
      <p data-visibility-reason class="font-body text-text-muted text-ui-sm">
        {props.visibility.state === "empty"
          ? `Switched on, but guests won't see it until it has content: add ${props.visibility.emptyHint}.`
          : (props.visibility.offNote ?? DEFAULT_OFF_NOTE)}
      </p>
    </Show>
  );
}

const INSTANT = "Applies immediately";

/** A small "applies immediately" marker for the controls that bypass the save
 *  bar (image upload/remove/crop, design selection) — the one visual cue that
 *  separates the two persistence models the builder mixes. In a frame under
 *  12rem its small caps are wider than the card, so it is set as a tag there. */
export function InstantBadge() {
  return (
    <>
      <Chip
        variant="outline"
        class="@max-[20rem]/frame:max-w-full @max-[20rem]/frame:whitespace-normal @max-[12rem]/frame:hidden"
      >
        {INSTANT}
      </Chip>
      <Chip
        variant="outline"
        treatment="tag"
        class="hidden max-w-full @max-[12rem]/frame:inline-flex"
      >
        {INSTANT}
      </Chip>
    </>
  );
}

/**
 * The chrome every builder section shares: a fieldset that doubles as an ARIA
 * `tabpanel` for the section nav's `id`/`aria-labelledby` pair (`props.id` is
 * both the fieldset's DOM id — the tab's `aria-controls` target — and half of
 * `${id}-tab`, the tab's own id), the micro-caps legend, the optional visibility
 * switch + reason line, the optional per-section reset, and the optional
 * description paragraph. Keeping this in one place is what keeps the section
 * cards from drifting apart.
 */
export function SectionCard(props: {
  id: string;
  legend: string;
  /** Present ⇒ the section has a visibility switch: render the "Show on the
   *  invite" switch and, while hidden, the reason. The state goes on the
   *  fieldset as `data-state`; the tabs show it to the organiser. */
  visibility?: SectionVisibility;
  description?: JSX.Element;
  /** Present ⇒ render a "Reset section" action that reverts the section's
   *  saveable fields to their defaults (a draft change — nothing is saved). */
  onReset?: () => void;
  /** The builder shows one card at a time (a tab, not a scroll) — the
   *  inactive cards stay MOUNTED (their draft state, dirty tracking and inline
   *  previews all live regardless of visibility) and are hidden with the
   *  native `hidden` attribute rather than unmounted. */
  hidden?: boolean;
  /** A tab on Content's section strip names this card (`${id}-tab`): it is
   *  that tab's panel. The other views' cards sit in the module's own panel,
   *  named by their legend. */
  tabPanel?: boolean;
  children: JSX.Element;
}) {
  return (
    <fieldset
      id={props.id}
      hidden={props.hidden}
      role={props.tabPanel ? "tabpanel" : undefined}
      aria-labelledby={props.tabPanel ? `${props.id}-tab` : undefined}
      data-state={props.visibility?.state}
      class="border-border flex flex-col gap-4 rounded-sm border p-4 @max-[24rem]/frame:min-w-0 @max-[12rem]/frame:p-2"
    >
      <legend class="px-2">
        <Eyebrow as="span" tone="muted">
          {props.legend}
        </Eyebrow>
      </legend>
      <Show when={props.visibility !== undefined || props.onReset}>
        <div class="flex flex-wrap items-center justify-between gap-3">
          <Show when={props.visibility} fallback={<span aria-hidden="true" />}>
            {(visibility) => (
              <Checkbox
                box="native"
                size="sm"
                checked={visibility().visible}
                onChange={(next) => visibility().onChange(next)}
                label="Show on the invite"
              />
            )}
          </Show>
          <Show when={props.onReset}>
            <Button variant="subtle" size="sm" type="button" onClick={() => props.onReset!()}>
              Reset section
            </Button>
          </Show>
        </div>
        <Show when={props.visibility}>
          {(visibility) => (
            <>
              <output data-section-status class="sr-only">
                {SECTION_STATE_LABELS[visibility().state]}
              </output>
              <VisibilityReason visibility={visibility()} />
            </>
          )}
        </Show>
      </Show>
      <Show when={props.description}>
        <p class="font-body text-text-muted text-ui-sm">{props.description}</p>
      </Show>
      {props.children}
    </fieldset>
  );
}

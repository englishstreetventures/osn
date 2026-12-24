import {
  DIETARY_PRESET_BAND,
  DIETARY_PRESETS,
  isDietaryPreset,
  presetLabel,
  type DietaryBand,
  type DietaryPreset,
} from "@cire/dietary";
import type { JSX } from "@solidjs/web";
import { createMemo, For, Show } from "solid-js";

const BAND_LABEL = {
  diet: "Diet",
  allergy: "Allergies",
  other: "",
} satisfies Readonly<Record<DietaryBand, string>>;

const BANDS = ["diet", "allergy", "other"] as const;

/**
 * `K` is what the caller's selection may hold. A caller that has proven every
 * key against the vocabulary leaves it at `DietaryPreset`; the guest sheet and
 * the organiser's editor pass `string`, because a response may carry a key the
 * server knows and this build does not (the vocabulary grows server-first).
 * Such a key gets a checked pill labelled by `presetLabel`, after every known
 * one, so whoever is answering can see it and untick it. It is handed back with
 * every other change, so an edit never shortens a stored answer.
 */
export interface DietaryPresetsProps<K extends string = DietaryPreset> {
  /** The current selection. Controlled — this component holds no state, so a
   *  change the caller refuses never shows as made. */
  value: readonly K[];
  onChange: (next: readonly (K | DietaryPreset)[]) => void;
  /** Disables every checkbox and the trigger: submitting, saved, or past the
   *  RSVP deadline. */
  disabled?: boolean;
  /** Names whose requirements these are, for the group's accessible name. */
  label?: string;
  /** Wrap the pills into rows, one band under another, instead of a sideways
   *  scrolling track. `true` wraps at every width (the popover shell's panel);
   *  `"md"` scrolls below the `md:` breakpoint and wraps from it (a sheet that
   *  keeps one width at every viewport and turns into a centred panel there);
   *  absent scrolls at every width. */
  wrap?: boolean | "md";
}

const LAYOUT = {
  scroll: {
    track: "gap-4 snap-x snap-proximity overflow-x-auto -m-1 p-1 scroll-px-1",
    band: "shrink-0 snap-start items-center",
    row: "shrink-0",
  },
  wrap: {
    track: "flex-col gap-4",
    band: "flex-col items-start",
    row: "flex-wrap",
  },
  md: {
    track:
      "gap-4 snap-x snap-proximity overflow-x-auto -m-1 p-1 scroll-px-1 md:snap-none md:overflow-x-visible md:m-0 md:p-0 md:flex-col",
    band: "shrink-0 snap-start items-center md:flex-col md:items-start",
    row: "shrink-0 md:flex-wrap",
  },
} as const;

function toggle<K extends string>(
  current: readonly K[],
  key: K | DietaryPreset,
  on: boolean,
): readonly (K | DietaryPreset)[] {
  const next = new Set<K | DietaryPreset>(current);
  if (on) next.add(key);
  else next.delete(key);
  const result: (K | DietaryPreset)[] = DIETARY_PRESETS.filter((k) => next.has(k));
  for (const k of next) if (!isDietaryPreset(k)) result.push(k);
  return result;
}

const PILL =
  "font-body border-ui-hairline text-ui-ink text-ui-sm relative flex shrink-0 cursor-pointer snap-start items-center gap-2 rounded-full border px-3 py-1.5 whitespace-nowrap select-none " +
  "transition-[color,background-color,border-color,box-shadow] duration-(--dur-fast,100ms) ease-[var(--ease-out,var(--ui-ease-out))] " +
  "has-[:checked]:duration-(--dur-base,150ms) has-[:checked]:ease-[var(--ease-in-out,var(--ui-ease-in-out))] " +
  "has-[:checked]:border-ui-accent-mark has-[:checked]:text-ui-accent-ink has-[:checked]:ring-2 has-[:checked]:ring-ui-accent-mark/60 " +
  "not-has-[:checked]:not-has-[:disabled]:hover:border-[color:color-mix(in_oklab,var(--ui-hairline),var(--ui-accent-mark,var(--ui-accent)))] " +
  "not-has-[:checked]:not-has-[:disabled]:hover:text-[color:color-mix(in_oklab,var(--ui-ink),var(--ui-accent-ink))] " +
  "not-has-[:checked]:not-has-[:disabled]:hover:ring-1 not-has-[:checked]:not-has-[:disabled]:hover:ring-ui-accent-mark/30 " +
  "has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-ui-focus " +
  "has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-50";

function PresetCheckbox(props: {
  preset: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}): JSX.Element {
  return (
    <label class={PILL}>
      <input
        type="checkbox"
        class="sr-only"
        checked={props.checked}
        disabled={props.disabled}
        onChange={(e) => {
          const next = e.currentTarget.checked;
          e.currentTarget.checked = props.checked;
          props.onChange(next);
        }}
      />
      <span aria-hidden="true" class="text-ui-accent-mark text-ui-xs leading-none">
        {props.checked ? "✓" : "+"}
      </span>
      {presetLabel(props.preset)}
    </label>
  );
}

/**
 * The bands, grouped once at module load.
 *
 * Reads only module constants, so a `createMemo` per instance computed the same
 * three groups again for every mounted picker and could never recompute — and a
 * household sheet mounts one per attending member.
 */
export const BANDED_PRESETS = BANDS.map((band) => ({
  band,
  presets: DIETARY_PRESETS.filter((k) => DIETARY_PRESET_BAND[k] === band),
}));

export default function DietaryPresets<K extends string = DietaryPreset>(
  props: DietaryPresetsProps<K>,
): JSX.Element {
  const selected = createMemo(() => new Set<string>(props.value));

  const unknown = createMemo<readonly K[]>((seen: readonly K[] = []) => {
    let next: K[] | undefined;
    for (const key of props.value) {
      if (isDietaryPreset(key) || presetLabel(key) === "") continue;
      if ((next ?? seen).includes(key)) continue;
      (next ??= [...seen]).push(key);
    }
    return next ?? seen;
  });

  const layout = () => LAYOUT[props.wrap === true ? "wrap" : props.wrap === "md" ? "md" : "scroll"];

  return (
    <fieldset
      aria-label={props.label ?? "Dietary requirements"}
      class="m-0 block min-w-0 border-0 p-0"
    >
      <div class={`flex min-w-0 ${layout().track}`}>
        <For each={BANDED_PRESETS}>
          {(group) => (
            <div class={`flex gap-2 ${layout().band}`}>
              <Show when={BAND_LABEL[group.band] !== ""}>
                <p class="font-body text-ui-ink-secondary tracking-ui-wider text-ui-xs shrink-0 uppercase">
                  {BAND_LABEL[group.band]}
                </p>
              </Show>
              <div class={`flex gap-2 ${layout().row}`}>
                <For each={group.presets}>
                  {(preset) => (
                    <PresetCheckbox
                      preset={preset}
                      checked={selected().has(preset)}
                      disabled={props.disabled}
                      onChange={(on) => props.onChange(toggle(props.value, preset, on))}
                    />
                  )}
                </For>
              </div>
            </div>
          )}
        </For>
        <Show when={unknown().length > 0}>
          <div class={`flex gap-2 ${layout().row}`}>
            <For each={unknown()}>
              {(key) => (
                <PresetCheckbox
                  preset={key}
                  checked={selected().has(key)}
                  disabled={props.disabled}
                  onChange={(on) => props.onChange(toggle(props.value, key, on))}
                />
              )}
            </For>
          </div>
        </Show>
      </div>
    </fieldset>
  );
}

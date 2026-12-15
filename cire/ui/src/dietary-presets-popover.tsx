import { presetLabels, type DietaryPreset } from "@cire/dietary";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import type { JSX } from "@solidjs/web";
import { createSignal, onCleanup, Show } from "solid-js";

import Button from "./button";
import DietaryPresets, { type DietaryPresetsProps } from "./dietary-presets";

const WIDE_QUERY = "(min-width: 48rem)";

function createIsWide() {
  const query =
    typeof window === "undefined" || typeof window.matchMedia !== "function"
      ? undefined
      : window.matchMedia(WIDE_QUERY);
  const [wide, setWide] = createSignal(query?.matches ?? false);
  if (!query) return wide;
  const onChange = (event: MediaQueryListEvent) => setWide(event.matches);
  query.addEventListener("change", onChange);
  onCleanup(() => query.removeEventListener("change", onChange));
  return wide;
}

function summarise(value: readonly string[]): string {
  const labels = presetLabels(value);
  if (labels.length === 0) return "Add dietary requirements";
  const shown = labels.slice(0, 2);
  const rest = labels.length - shown.length;
  return rest > 0 ? `${shown.join(", ")} +${rest}` : shown.join(", ");
}

export default function DietaryPresetsPopover<K extends string = DietaryPreset>(
  props: DietaryPresetsProps<K>,
): JSX.Element {
  const wide = createIsWide();

  return (
    <Show when={wide()} fallback={<DietaryPresets {...props} />}>
      <Popover>
        <PopoverTrigger
          disabled={props.disabled}
          render={(attrs) => (
            <Button
              {...attrs}
              variant="field"
              size="form"
              class="w-full justify-between text-left"
            />
          )}
        >
          <span class={{ "text-ui-ink-secondary": props.value.length === 0 }}>
            {summarise(props.value)}
          </span>
          <span aria-hidden="true" class="text-ui-ink-secondary text-ui-xs">
            ▾
          </span>
        </PopoverTrigger>
        <PopoverContent
          side="bottom"
          align="start"
          sideOffset={6}
          padding="none"
          variant="accent"
          class="w-auto max-w-xs"
        >
          <div class="text-ui-sm p-4 wrap-break-word">
            <DietaryPresets {...props} wrap />
          </div>
        </PopoverContent>
      </Popover>
    </Show>
  );
}

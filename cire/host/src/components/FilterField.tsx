import { CONTROL_HEIGHT, controlClass, controlSearchClearClass } from "@shared/ui/ui/control";
import type { SafeProps } from "@shared/ui/ui/props";
import { Select, type SelectProps } from "@shared/ui/ui/select";
import { omit } from "solid-js";

import { Search } from "./icons";

/** A filter's edge and ground, on the field itself: quiet at rest, the strong hairline under the pointer and with focus. */
export const FILTER_EDGE =
  "border-border bg-[color:var(--pill-ground)] hover:border-border-strong focus-visible:border-border-strong " +
  "transition-ui-colors duration-(--dur-fast) ease-(--ease-out)";

const SELECT_EDGE =
  "[&>select]:border-border [&>select]:bg-[color:var(--pill-ground)] [&>select:hover]:border-border-strong [&>select:focus-visible]:border-border-strong " +
  "[&>select]:transition-ui-colors [&>select]:duration-(--dur-fast) [&>select]:ease-(--ease-out)";

/**
 * A search box with its magnifier. The shared control's own `sm` box, drawn on
 * a native input here rather than through `Input`, because the magnifier needs
 * room the shared field's padding does not leave and `Input` owns its padding.
 * `type` stays the caller's: a box that searches is `search`.
 */
export function FilterSearch(props: Omit<SafeProps<"input">, "size" | "class">) {
  return (
    <span class="relative flex w-full min-w-0 items-center">
      <Search
        data-filter-glyph="true"
        aria-hidden="true"
        strokeWidth={1.75}
        class="text-text-muted pointer-events-none absolute start-2.5 size-3.5"
      />
      <input
        {...props}
        class={`flex ${CONTROL_HEIGHT.sm} ${controlClass("sm", `${props.type === "search" ? `${controlSearchClearClass()} ` : ""}ps-7.5 ${FILTER_EDGE}`)}`}
      />
    </span>
  );
}

/** A select that narrows a list; its chevron is its mark. */
export function FilterSelect(props: Omit<SelectProps, "size">) {
  const rest = omit(props, "class");
  return (
    <Select {...rest} size="sm" class={`${SELECT_EDGE}${props.class ? ` ${props.class}` : ""}`} />
  );
}

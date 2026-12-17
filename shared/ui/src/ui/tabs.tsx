import type { JSX } from "@solidjs/web";
import {
  Tabs as SdkTabs,
  TabsList as SdkTabsList,
  TabsPanel as SdkTabsPanel,
  TabsTab as SdkTabsTab,
} from "@ui-sdk/solid/tabs";
import { clsx } from "clsx";
import type { Component } from "solid-js";

type TabsProps = {
  /** The chosen tab, held by the caller. Leave it out for a set that holds its own. */
  value?: string;
  /** The tab chosen first in a set that holds its own; the first usable tab otherwise. */
  defaultValue?: string;
  /** A press or an arrow key chose `value`. A held `value` moves only when the caller sets it. */
  onValueChange?: (value: string) => void;
  /** `"vertical"` moves with Up and Down instead of Left and Right. */
  orientation?: "horizontal" | "vertical";
  /** `"manual"` moves the focus with the arrow keys and chooses on Enter or Space. */
  activation?: "automatic" | "manual";
  class?: string;
  children?: JSX.Element;
};

/**
 * A set of tabs on UI SDK's: one chosen at a time, each with an optional
 * `TabsContent` panel of the same `value`.
 *
 * The arrow keys move the focus along the list and choose the tab they land on,
 * wrapping at either end; Home and End go to the first and last. A disabled
 * tab takes the focus, so a reader can find it, and is never chosen. A tab
 * points `aria-controls` at its panel only while that panel is on the page, so
 * a set drawn without panels, whose caller shows the content itself, points at
 * nothing.
 */
const Tabs: Component<TabsProps> = (props) => (
  <SdkTabs
    value={props.value}
    defaultValue={props.defaultValue}
    onValueChange={(value) => {
      if (value !== null) props.onValueChange?.(value);
    }}
    orientation={props.orientation}
    activation={props.activation}
    class={props.class}
  >
    {props.children}
  </SdkTabs>
);

/** The row of tabs. Name it with `aria-label` or `aria-labelledby`. */
const TabsList: Component<{
  class?: string;
  children?: JSX.Element;
  "aria-label"?: string;
  "aria-labelledby"?: string;
}> = (props) => (
  <SdkTabsList
    class={clsx("base:flex base:gap-1", props.class)}
    aria-label={props["aria-label"]}
    aria-labelledby={props["aria-labelledby"]}
  >
    {props.children}
  </SdkTabsList>
);

const TABS_TRIGGER_SIZE = {
  sm: "base:px-2 base:py-1 base:text-ui-sm",
  md: "base:px-3 base:py-1.5 base:text-ui-base",
} satisfies Readonly<Record<"sm" | "md", string>>;

/** One tab, a `<button type="button">`, drawn on the accent while it is chosen. */
const TabsTrigger: Component<{
  value: string;
  class?: string;
  children?: JSX.Element;
  disabled?: boolean;
  size?: "sm" | "md";
}> = (props) => (
  <SdkTabsTab
    value={props.value}
    disabled={props.disabled}
    class={clsx(
      "base:rounded-ui-md base:font-medium base:transition-colors",
      TABS_TRIGGER_SIZE[props.size ?? "md"],
      "base:text-ui-ink-secondary base:hover:bg-ui-surface-sunk",
      "base:data-[selected]:bg-ui-accent base:data-[selected]:text-ui-on-accent",
      "base:forced-colors:data-[selected]:underline base:forced-colors:data-[selected]:underline-offset-4",
      props.class,
    )}
  >
    {props.children}
  </SdkTabsTab>
);

/** The panel for the tab of the same `value`, on the page only while that tab is chosen. */
const TabsContent: Component<{ value: string; class?: string; children?: JSX.Element }> = (
  props,
) => (
  <SdkTabsPanel
    value={props.value}
    class={clsx(
      "base:mt-2 base:rounded-ui-md",
      "base:focus-visible:outline-2 base:focus-visible:outline-offset-2 base:focus-visible:outline-ui-focus",
      props.class,
    )}
  >
    {props.children}
  </SdkTabsPanel>
);

export { Tabs, TabsList, TabsTrigger, TabsContent };

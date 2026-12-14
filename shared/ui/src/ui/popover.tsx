import type { ComponentProps, JSX } from "@solidjs/web";
import {
  Popover as SdkPopover,
  PopoverContent as SdkPopoverContent,
  PopoverDescription as SdkPopoverDescription,
  PopoverTitle as SdkPopoverTitle,
  PopoverTrigger as SdkPopoverTrigger,
  type PopoverContentProps as SdkPopoverContentProps,
  type PopoverOptions,
  type PopoverTriggerState,
} from "@ui-sdk/solid/popover";
import type { RenderProp } from "@ui-sdk/solid/primitive";
import { clsx } from "clsx";
import { createContext, createSignal, omit, useContext, type ParentComponent } from "solid-js";

import { portalMount } from "./portal-mount";
import type { PartProps, SafeProps } from "./props";

type Side = "top" | "right" | "bottom" | "left";
type Align = "start" | "center" | "end";
type Rect = { x: number; y: number; width: number; height: number };
type Anchor = HTMLElement | { getBoundingClientRect: () => Rect };

const EDGE = 8;

interface TriggerSlot {
  el?: HTMLElement;
}

const TriggerContext = createContext<TriggerSlot | null>(null);

type PopoverProps = Pick<PopoverOptions, "open" | "defaultOpen" | "onOpenChange" | "modal"> & {
  children?: JSX.Element;
};

/**
 * The popover's root: UI SDK's, not modal unless `modal` says so —
 * `"trap-focus"` keeps Tab inside the open panel and leaves the page free to
 * scroll, as a small form wants. `open` and `onOpenChange` control it;
 * `onOpenChange` hears why it closes (`details.reason`, and the press in
 * `details.event`), so a caller can refuse a close by not passing it on.
 */
function Popover(props: PopoverProps) {
  const trigger: TriggerSlot = {};
  return (
    <TriggerContext value={trigger}>
      <SdkPopover {...omit(props, "children")}>{props.children}</SdkPopover>
    </TriggerContext>
  );
}

type PopoverTriggerProps = PartProps<SafeProps<"button">> & {
  disabled?: boolean;
  /** Draws the trigger as another element, such as a `Button`: spread the attributes on it. */
  render?: RenderProp<PopoverTriggerState>;
};

/** The button that opens the popover: a native `<button type="button">`, unless `render` draws it. */
function PopoverTrigger(props: PopoverTriggerProps) {
  const trigger = useContext(TriggerContext);
  const others = omit(props, "ref");
  return (
    <SdkPopoverTrigger
      ref={[
        (el: HTMLElement) => {
          if (trigger) trigger.el = el;
        },
        props.ref,
      ]}
      {...others}
    />
  );
}

const POPOVER_PADDING = {
  none: "",
  tight: "base:p-1",
  default: "base:p-2",
  loose: "base:p-3",
} satisfies Readonly<Record<"none" | "tight" | "default" | "loose", string>>;

const PANEL_BOX =
  "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:pointer-events-auto base:z-50 base:w-60 base:rounded-ui-md base:border base:outline-none";

const PANEL = {
  default: `${PANEL_BOX} base:wrap-break-word base:text-ui-sm base:shadow-md`,
  accent: `${PANEL_BOX} base:shadow-[var(--elev-2,var(--ui-elev-2))]`,
} satisfies Readonly<Record<"default" | "accent", string>>;

const OUTLINE =
  "base:forced-colors:focus-visible:outline-2 base:forced-colors:focus-visible:outline-offset-2 base:forced-colors:focus-visible:outline-solid";

const RING = "base:focus-visible:ring-2 base:focus-visible:ring-ui-focus";

const MOTION =
  "base:data-[open]:animate-in base:data-[open]:fade-in-0 base:data-[open]:zoom-in base:data-[ending-style]:animate-out base:data-[ending-style]:fade-out-0 base:data-[ending-style]:zoom-out [&[data-ending-style]_*]:transition-none";

const CORNER =
  "base:data-[side=bottom]:data-[align=center]:origin-top base:data-[side=bottom]:data-[align=start]:origin-top-left base:data-[side=bottom]:data-[align=end]:origin-top-right base:data-[side=top]:data-[align=center]:origin-bottom base:data-[side=top]:data-[align=start]:origin-bottom-left base:data-[side=top]:data-[align=end]:origin-bottom-right base:data-[side=left]:data-[align=center]:origin-right base:data-[side=left]:data-[align=start]:origin-top-right base:data-[side=left]:data-[align=end]:origin-bottom-right base:data-[side=right]:data-[align=center]:origin-left base:data-[side=right]:data-[align=start]:origin-top-left base:data-[side=right]:data-[align=end]:origin-bottom-left";

function flipped(wanted: "start" | "end", side: Side, anchor: Rect, panel: HTMLElement) {
  const across = side === "top" || side === "bottom";
  const size = across ? panel.offsetWidth : panel.offsetHeight;
  const from = across ? anchor.x : anchor.y;
  const to = from + (across ? anchor.width : anchor.height);
  const room = (across ? window.innerWidth : window.innerHeight) - EDGE;
  const pastEnd = from + size - room;
  const pastStart = EDGE - (to - size);
  if (wanted === "start") return pastEnd > 0 && pastStart < pastEnd ? "end" : "start";
  return pastStart > 0 && pastEnd < pastStart ? "start" : "end";
}

type PopoverContentProps = PartProps<SafeProps<"div">> &
  Pick<SdkPopoverContentProps, "initialFocus" | "finalFocus"> & {
    padding?: keyof typeof POPOVER_PADDING;
    variant?: keyof typeof PANEL;
    side?: Side;
    align?: Align;
    flipAlign?: boolean;
    sideOffset?: number;
    anchor?: Anchor;
    container?: Element | null;
    motion?: string;
    focusRing?: boolean;
  };

/**
 * The panel, placed against its trigger, or against `anchor` for a popover
 * with none. `side` defaults to `"bottom"` and `align` to `"center"`; it
 * flips to the other side where there is no room, and from one end of the
 * anchor to the other, as Kobalte did, where its own end would pass the
 * window's 8px margin and the other passes it by less, worked out each time UI
 * SDK places it: as it opens, and again whenever one of its props changes
 * while it is open. `flipAlign={false}` keeps the alignment asked for, and UI
 * SDK slides the panel inside the window instead. `sideOffset` is the gap, 0
 * by default.
 *
 * Focus stays where it is as it opens; `initialFocus` moves it in, and
 * `finalFocus` says where it goes back to on a close from inside, or after a
 * press on a spot that takes no focus. Tab from the open trigger moves into the
 * panel: to its first control, or to the panel itself, which then draws the
 * focus ring. A panel its caller focuses as it opens draws none, as a dialog's
 * does; in a contrast theme every focused panel draws a solid outline.
 * `focusRing={false}` draws neither, for a caller that shows focus its own
 * way.
 *
 * It renders into the last open modal `<dialog>` (`portalMount`), else
 * `<body>`, read as it appears; `container` overrides that. `container={null}`
 * leaves it where UI SDK puts it: where it is written, in the top layer, so it
 * stays in that place's form and inherits what the house panel does not set;
 * in `<body>` where the browser has no top layer; and inside another UI SDK
 * popup, in that popup's container. `undefined` is the house default, so an
 * expression that can be `undefined` ends in `?? null`. It carries `data-kb-top-layer`, so a Kobalte
 * `Dialog` it opens from neither hides it from assistive tech nor counts a
 * press on it as outside.
 *
 * `variant="accent"` is cire's portal look, as the menu's `accent`
 * (`menu-classes.ts`): the same raised panel on the app's own `--elev-2`
 * shadow, else the contract's `--ui-elev-2`, with no text size or wrapping of
 * its own, so it keeps the text of where it is written. `padding` is `"none"`,
 * `"tight"`, `"default"` or `"loose"`.
 *
 * It grows from the corner facing its anchor (left-to-right only) and leaves
 * on the shared exit; a transition starting inside it as it closes does not
 * hold it on the page. `motion` names a class that brings the caller's own
 * entry, exit and grow corner instead: the house's go, and a transition
 * inside the panel as it closes then runs as the caller's styles say.
 */
const PopoverContent: ParentComponent<PopoverContentProps> = (props) => {
  const trigger = useContext(TriggerContext);
  const [panel, setPanel] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  const others = omit(
    props,
    "class",
    "padding",
    "variant",
    "side",
    "align",
    "flipAlign",
    "sideOffset",
    "anchor",
    "initialFocus",
    "finalFocus",
    "container",
    "motion",
    "focusRing",
    "ref",
    "children",
  );
  const align = (): Align => {
    const wanted = props.align ?? "center";
    const anchor = props.anchor ?? trigger?.el;
    const el = panel();
    if (wanted === "center" || props.flipAlign === false || !anchor || !el?.isConnected) {
      return wanted;
    }
    return flipped(wanted, props.side ?? "bottom", anchor.getBoundingClientRect(), el);
  };
  const container = () =>
    props.container === null
      ? null
      : (props.container ??
        portalMount() ??
        (typeof document === "undefined" ? null : document.body));
  return (
    <SdkPopoverContent
      ref={[
        (el: HTMLElement) => {
          setPanel(el);
        },
        props.ref,
      ]}
      side={props.side ?? "bottom"}
      align={align()}
      sideOffset={props.sideOffset ?? 0}
      anchor={props.anchor}
      initialFocus={props.initialFocus ?? "none"}
      finalFocus={props.finalFocus}
      container={container()}
      data-kb-top-layer=""
      class={clsx(
        PANEL[props.variant ?? "default"],
        props.focusRing !== false && [OUTLINE, (props.initialFocus ?? "none") === "none" && RING],
        POPOVER_PADDING[props.padding ?? "default"],
        props.motion ?? [MOTION, CORNER],
        props.class,
      )}
      {...others}
    >
      <div data-kb-top-layer="" class="contents">
        {props.children}
      </div>
    </SdkPopoverContent>
  );
};

type PopoverTitleProps = Omit<
  ComponentProps<typeof SdkPopoverTitle>,
  "innerHTML" | "innerText" | "textContent"
>;

/** The panel's title, which names it: an `<h2>`, unless `render` draws it as another element. */
function PopoverTitle(props: PopoverTitleProps) {
  return <SdkPopoverTitle {...props} />;
}

type PopoverDescriptionProps = Omit<
  ComponentProps<typeof SdkPopoverDescription>,
  "innerHTML" | "innerText" | "textContent"
>;

/** A sentence that describes the panel while it is open: a `<p>`, unless `render` draws it as another element. */
function PopoverDescription(props: PopoverDescriptionProps) {
  return <SdkPopoverDescription {...props} />;
}

export { Popover, PopoverTrigger, PopoverContent, PopoverTitle, PopoverDescription };
export type {
  PopoverProps,
  PopoverTriggerProps,
  PopoverContentProps,
  PopoverTitleProps,
  PopoverDescriptionProps,
};

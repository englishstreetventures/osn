import type { JSX } from "@solidjs/web";
import {
  Popover as SdkPopover,
  PopoverContent as SdkPopoverContent,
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

type PopoverProps = Pick<PopoverOptions, "open" | "defaultOpen" | "onOpenChange"> & {
  children?: JSX.Element;
};

/**
 * The popover's root: UI SDK's, not modal. `open` and `onOpenChange` control
 * it; `onOpenChange` hears why it closes (`details.reason`, and the press in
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
} satisfies Readonly<Record<"none" | "tight" | "default", string>>;

const PANEL =
  "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:pointer-events-auto base:z-50 base:w-60 base:wrap-break-word base:rounded-ui-md base:border base:text-ui-sm base:shadow-md base:outline-none base:forced-colors:focus-visible:outline-2 base:forced-colors:focus-visible:outline-offset-2 base:forced-colors:focus-visible:outline-solid";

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
    side?: Side;
    align?: Align;
    sideOffset?: number;
    anchor?: Anchor;
    container?: Element;
  };

/**
 * The panel, placed against its trigger, or against `anchor` for a popover
 * with none. `side` defaults to `"bottom"` and `align` to `"center"`; it
 * flips to the other side where there is no room, and from one end of the
 * anchor to the other, as Kobalte did, where its own end would pass the
 * window's 8px margin and the other passes it by less, worked out each time it
 * opens. `sideOffset` is the gap, 0 by default.
 *
 * Focus stays where it is as it opens; `initialFocus` moves it in, and
 * `finalFocus` says where it goes back to on a close from inside, or after a
 * press on a spot that takes no focus. Tab from the open trigger moves into the
 * panel: to its first control, or to the panel itself, which then draws the
 * focus ring. A panel its caller focuses as it opens draws none, as a dialog's
 * does; in a contrast theme every focused panel draws a solid outline.
 *
 * It renders into the last open modal `<dialog>` (`portalMount`), else
 * `<body>`, read as it appears; `container` overrides that. It carries
 * `data-kb-top-layer`, so a Kobalte `Dialog` it opens from neither hides it
 * from assistive tech nor counts a press on it as outside.
 *
 * It grows from the corner facing its anchor (left-to-right only) and leaves
 * on the shared exit;
 * a transition starting inside it as it closes does not hold it on the page.
 */
const PopoverContent: ParentComponent<PopoverContentProps> = (props) => {
  const trigger = useContext(TriggerContext);
  const [panel, setPanel] = createSignal<HTMLElement | undefined>(undefined, { ownedWrite: true });
  const others = omit(
    props,
    "class",
    "padding",
    "side",
    "align",
    "sideOffset",
    "anchor",
    "initialFocus",
    "finalFocus",
    "container",
    "ref",
    "children",
  );
  let flip:
    | { panel: HTMLElement; anchor: Anchor; wanted: Align; side: Side; align: Align }
    | undefined;
  const align = (): Align => {
    const wanted = props.align ?? "center";
    const anchor = props.anchor ?? trigger?.el;
    const el = panel();
    if (wanted === "center" || !anchor || !el?.isConnected) return wanted;
    const side = props.side ?? "bottom";
    if (
      flip?.panel === el &&
      flip.anchor === anchor &&
      flip.wanted === wanted &&
      flip.side === side
    ) {
      return flip.align;
    }
    flip = {
      panel: el,
      anchor,
      wanted,
      side,
      align: flipped(wanted, side, anchor.getBoundingClientRect(), el),
    };
    return flip.align;
  };
  const container = () =>
    props.container ?? portalMount() ?? (typeof document === "undefined" ? null : document.body);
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
        PANEL,
        (props.initialFocus ?? "none") === "none" && RING,
        POPOVER_PADDING[props.padding ?? "default"],
        MOTION,
        CORNER,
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

export { Popover, PopoverTrigger, PopoverContent };
export type { PopoverProps, PopoverTriggerProps, PopoverContentProps };

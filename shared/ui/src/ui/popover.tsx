import {
  Popover as KobaltePopover,
  type PopoverContentOptions,
  type PopoverRootProps,
} from "@kobalte/core/popover";
import { clsx } from "clsx";
import { createSignal, omit, type ParentComponent } from "solid-js";

import { createExitHold, ExitHoldContext, useExitPart } from "./exit-hold";
import { portalMount } from "./portal-mount";
import type { PartProps, SafeProps } from "./props";

/**
 * The popover's root: Kobalte's, with the open state held here so the panel
 * stays drawn while it leaves (`exit-hold.ts`). It takes Kobalte's root
 * props, `open`, `defaultOpen` and `onOpenChange` among them, as Kobalte's
 * root does.
 */
function Popover(props: PopoverRootProps) {
  const [held, setHeld] = createSignal(() => props.defaultOpen ?? false);
  const isOpen = () => props.open ?? held();
  const change = (open: boolean) => {
    setHeld(open);
    props.onOpenChange?.(open);
  };
  const exit = createExitHold(isOpen);
  const others = omit(props, "open", "defaultOpen", "onOpenChange", "forceMount", "children");
  return (
    <ExitHoldContext value={exit}>
      <KobaltePopover
        {...others}
        open={isOpen()}
        onOpenChange={change}
        forceMount={props.forceMount === true || exit.mounted()}
      >
        {props.children}
      </KobaltePopover>
    </ExitHoldContext>
  );
}

const PopoverTrigger = KobaltePopover.Trigger;
const PopoverAnchor = KobaltePopover.Anchor;
const PopoverClose = KobaltePopover.CloseButton;

const POPOVER_PADDING = {
  none: "",
  tight: "base:p-1",
  default: "base:p-2",
} satisfies Readonly<Record<"none" | "tight" | "default", string>>;

/**
 * The panel. `onOpenAutoFocus`, `onCloseAutoFocus` and `onInteractOutside` are
 * Kobalte's, for a popover anchored to something other than its own trigger:
 * the caller then says which presses count as outside and where focus returns.
 */
const PopoverContent: ParentComponent<
  PartProps<SafeProps<"div">> &
    Pick<PopoverContentOptions, "onOpenAutoFocus" | "onCloseAutoFocus" | "onInteractOutside"> & {
      padding?: keyof typeof POPOVER_PADDING;
    }
> = (props) => {
  const others = omit(props, "class", "onOpenAutoFocus", "padding", "ref");
  const ref = useExitPart<HTMLDivElement>(props.ref);
  return (
    <KobaltePopover.Portal mount={portalMount()}>
      <KobaltePopover.Content
        ref={ref}
        class={clsx(
          "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:w-60 base:rounded-ui-md base:border base:text-ui-sm base:shadow-md base:outline-none",
          POPOVER_PADDING[props.padding ?? "default"],
          "base:origin-(--kb-popper-content-transform-origin) base:data-[expanded]:animate-in base:data-[closed]:animate-out base:data-[closed]:fade-out-0 base:data-[expanded]:fade-in-0 base:data-[closed]:zoom-out base:data-[expanded]:zoom-in",
          props.class,
        )}
        data-kb-top-layer=""
        onOpenAutoFocus={props.onOpenAutoFocus}
        {...others}
      />
    </KobaltePopover.Portal>
  );
};

export { Popover, PopoverTrigger, PopoverAnchor, PopoverClose, PopoverContent };

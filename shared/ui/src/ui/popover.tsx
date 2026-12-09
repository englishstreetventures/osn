import { Popover as KobaltePopover, type PopoverContentOptions } from "@kobalte/core/popover";
import { clsx } from "clsx";
import { splitProps, type ParentComponent } from "solid-js";

import { portalMount } from "./portal-mount";
import type { SafeProps } from "./props";

const Popover = KobaltePopover;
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
  SafeProps<"div"> &
    Pick<PopoverContentOptions, "onOpenAutoFocus" | "onCloseAutoFocus" | "onInteractOutside"> & {
      padding?: keyof typeof POPOVER_PADDING;
    }
> = (props) => {
  const [local, others] = splitProps(props, ["class", "onOpenAutoFocus", "padding"]);
  return (
    <KobaltePopover.Portal mount={portalMount()}>
      <KobaltePopover.Content
        class={clsx(
          "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:z-50 base:w-60 base:rounded-ui-md base:border base:text-ui-sm base:shadow-md base:outline-none",
          POPOVER_PADDING[local.padding ?? "default"],
          "base:origin-(--kb-popper-content-transform-origin) base:data-[expanded]:animate-in base:data-[closed]:animate-out base:data-[closed]:fade-out-0 base:data-[expanded]:fade-in-0 base:data-[closed]:zoom-out base:data-[expanded]:zoom-in",
          local.class,
        )}
        data-kb-top-layer=""
        onOpenAutoFocus={local.onOpenAutoFocus}
        {...others}
      />
    </KobaltePopover.Portal>
  );
};

export { Popover, PopoverTrigger, PopoverAnchor, PopoverClose, PopoverContent };

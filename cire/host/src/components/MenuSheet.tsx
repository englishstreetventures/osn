import { buttonClass } from "@cire/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@shared/ui/ui/dialog";
import X from "lucide-solid/icons/x";
import type { JSX } from "solid-js";

/**
 * The phone's module menu: `@shared/ui`'s sheet at every width (`bottom`).
 * The menu mounts only below the shell's rail breakpoint, a container the
 * window's `md` cannot see, so it takes the sheet that does not ask the
 * window. Its title row drags it down to close.
 *
 * Its own module, loaded lazily by `ModuleSidebar` once its probe has said the
 * bottom bar shows, so the shared dialog's drag and spring ship in a chunk a
 * phone fetches as the bar mounts and a desk never fetches at all.
 *
 * Kobalte gives focus back only to a trigger of its own, and the bar's More is
 * a plain button, so `onClosed` is where the caller puts focus back.
 */
export default function MenuSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onClosed: () => void;
  children: JSX.Element;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        presentation="bottom"
        class="@container/menu"
        onCloseAutoFocus={(event: Event) => {
          if (event.defaultPrevented) return;
          event.preventDefault();
          props.onClosed();
        }}
      >
        <DialogHeader>
          <DialogTitle>Wedding modules</DialogTitle>
          <DialogClose
            aria-label="Close modules"
            class={buttonClass({ variant: "bare", size: "icon" })}
          >
            <X aria-hidden="true" strokeWidth={1.75} class="size-4" />
          </DialogClose>
        </DialogHeader>
        {props.children}
      </DialogContent>
    </Dialog>
  );
}

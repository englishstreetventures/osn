import { buttonClass } from "@cire/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@shared/ui/ui/dialog";
import type { JSX } from "@solidjs/web";

import { X } from "./icons";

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
 * The bar's More is a plain button, not a trigger of the dialog's own, so
 * `returnFocus` names where focus goes back as the sheet closes, read at the
 * close; `null` leaves it to the dialog.
 */
export default function MenuSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  returnFocus: () => HTMLElement | null;
  children: JSX.Element;
}) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent presentation="bottom" class="@container/menu" finalFocus={props.returnFocus}>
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

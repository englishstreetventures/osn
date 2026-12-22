import { toast } from "@shared/toast";
import { onCleanup } from "solid-js";

import { haptic } from "./touch-feedback";

/** The row is gone: by this DELETE, or by one a co-host sent first, which answers 404. */
export const isGone = (res: Response): boolean => res.ok || res.status === 404;

/**
 * Says that a delete was refused: `here` on the screen it was made from while
 * that is up, else `elsewhere` in a toast, since the undo window outlives the
 * screen. Call it as the screen is set up.
 */
export function createDeleteRefusal(
  show: (message: string) => void,
): (here: string, elsewhere: string) => void {
  let up = true;
  onCleanup(() => {
    up = false;
  });
  return (here, elsewhere) => {
    haptic("reject");
    if (up) show(here);
    else toast.error(elsewhere);
  };
}

import { onCleanup } from "solid-js";

interface PointerDwell {
  /** The pointer reached the trigger. */
  enterTrigger: (event: PointerEvent) => void;
  /** The pointer reached what the dwell opened. */
  enterCard: (event: PointerEvent) => void;
  /** The pointer left the trigger or the card. */
  leave: (event: PointerEvent) => void;
  /** Drop both timers. */
  cancel: () => void;
}

export function createPointerDwell(options: {
  openDelay: number;
  closeDelay: number;
  onDwell: () => void;
  onLeave: () => void;
  /** Whether a leave now has anything to close. Read when the pointer leaves;
   *  `onLeave` still decides when the delay is up. */
  armLeave?: () => boolean;
}): PointerDwell {
  let openTimer: ReturnType<typeof setTimeout> | undefined;
  let closeTimer: ReturnType<typeof setTimeout> | undefined;

  const stopOpening = () => {
    clearTimeout(openTimer);
    openTimer = undefined;
  };
  const stopClosing = () => {
    clearTimeout(closeTimer);
    closeTimer = undefined;
  };
  const cancel = () => {
    stopOpening();
    stopClosing();
  };
  onCleanup(cancel);

  const isTouch = (event: PointerEvent) => event.pointerType === "touch";

  return {
    enterTrigger(event) {
      if (isTouch(event)) return;
      stopClosing();
      openTimer ??= setTimeout(() => {
        openTimer = undefined;
        options.onDwell();
      }, options.openDelay);
    },
    enterCard(event) {
      if (isTouch(event)) return;
      stopClosing();
    },
    leave(event) {
      if (isTouch(event)) return;
      stopOpening();
      if (options.armLeave?.() === false) return;
      closeTimer ??= setTimeout(() => {
        closeTimer = undefined;
        options.onLeave();
      }, options.closeDelay);
    },
    cancel,
  };
}

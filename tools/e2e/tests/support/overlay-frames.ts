import type { Page } from "@playwright/test";

/** The keyframes an overlay opens or closes on as a card. */
export type OverlayRun = "ui-enter" | "ui-exit";

/** A `Dialog` sheet below `md` moving in or out, which it does on transitions alone. */
export type SheetMove = "sheet-in" | "sheet-out";

/** A `Modal`'s `<dialog>` coming in from `@starting-style`, or leaving on `data-closing`: transitions too. */
export type ModalMove = "modal-in" | "modal-out";

/** What the panel computed on the held frame. */
export interface HeldFrame {
  /** The computed `transform`, as the browser wrote it. */
  transform: string;
  /** No scale and no shift: the transform is the identity matrix. */
  identity: boolean;
  /** The matrix's horizontal scale, to three places. */
  scale: number;
  /** The transform's own vertical shift, to the whole px. */
  rise: number;
  opacity: number;
  /** How far the panel sits below the window's bottom edge, to the whole px. */
  shiftY: number;
  /** The panel's height, to the whole px. */
  height: number;
}

type Read = Pick<HeldFrame, "transform" | "opacity" | "shiftY" | "height">;

interface HeldWindow {
  __heldFrames?: Record<string, Read | undefined>;
}

/**
 * Holds the first `run` that starts on an element matching `selector`, at
 * `at` (0 to 1) of the way through: a keyframe run by name, or a sheet's or a
 * `Modal`'s first `transform` or `opacity` transition as it opens or closes.
 * Returns a read that waits until the frame has been caught, then gives it
 * back.
 */
export async function holdOverlay(
  page: Page,
  selector: string,
  run: OverlayRun | SheetMove | ModalMove,
  at: number,
): Promise<() => Promise<HeldFrame>> {
  const key = `${selector}|${run}`;
  await page.evaluate(
    ([sel, name, fraction, slot]) => {
      const held = ((window as HeldWindow).__heldFrames ??= {});
      held[slot] = undefined;
      const sheet = name === "sheet-in" || name === "sheet-out";
      const modal = name === "modal-in" || name === "modal-out";
      const type = sheet || modal ? "transitionrun" : "animationstart";
      const listen = (event: Event) => {
        if (sheet || modal) {
          const move = event as TransitionEvent;
          if (move.pseudoElement !== "") return;
          if (move.propertyName !== "transform" && move.propertyName !== "opacity") return;
        } else if ((event as AnimationEvent).animationName !== name) return;
        const panel = event.target;
        if (!(panel instanceof HTMLElement) || !panel.matches(sel)) return;
        if (sheet) {
          const ok =
            name === "sheet-in"
              ? panel.hasAttribute("data-open") && !panel.hasAttribute("data-starting-style")
              : panel.hasAttribute("data-ending-style");
          if (!ok) return;
        }
        if (modal && panel.hasAttribute("data-closing") !== (name === "modal-out")) return;
        document.removeEventListener(type, listen, true);
        const before = panel.previousElementSibling;
        const scrim =
          !modal && before instanceof HTMLElement && getComputedStyle(before).position === "fixed"
            ? [before]
            : [];
        const runs = [panel, ...scrim].flatMap((el) => el.getAnimations());
        for (const each of runs) {
          each.pause();
          each.currentTime = Number(each.effect?.getComputedTiming().duration ?? 0) * fraction;
        }
        const style = getComputedStyle(panel);
        const box = panel.getBoundingClientRect();
        held[slot] = {
          transform: style.transform,
          opacity: Number(style.opacity),
          shiftY: Math.round(box.bottom - window.innerHeight),
          height: Math.round(box.height),
        };
        for (const each of runs) each.finish();
      };
      document.addEventListener(type, listen, true);
    },
    [selector, run, at, key] as const,
  );
  return async () => {
    await page.waitForFunction(
      (slot) => (window as HeldWindow).__heldFrames?.[slot] !== undefined,
      key,
    );
    return page.evaluate((slot) => {
      const frame = (window as HeldWindow).__heldFrames![slot]!;
      const matrix = new DOMMatrix(frame.transform === "none" ? undefined : frame.transform);
      return {
        ...frame,
        identity: matrix.isIdentity,
        scale: Math.round(matrix.a * 1000) / 1000,
        rise: Math.round(matrix.f),
      };
    }, key);
  };
}

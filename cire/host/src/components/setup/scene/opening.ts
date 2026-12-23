import { type Accessor, createSignal, onSettled } from "solid-js";

import { EASE_OUT, fade, still } from "./motion";

/** The dark a new wedding opens from: it is dark, then the light comes up on a
 *  blank card, then it is over. */
export type Opening = "dark" | "lit" | "done";

const FONTS_WAIT_MS = 500;
const LIT_MS = 1_500;
const STILL_FADE_MS = 320;
const ENDS = ["pointerdown", "keydown", "input"] as const;

const frames = (n: number) =>
  new Promise<void>((resolve) => {
    const next = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => next(left - 1));
    next(n);
  });
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Plays the opening once when `plays`, starting dark before anything is drawn.
 * Any key, press or typing ends it at once, and is not kept from what it was
 * meant for. `dark` finds the dark ground, which is all that fades for a reader
 * who wants less motion.
 */
export function createOpening(
  plays: boolean,
  dark: () => HTMLElement | undefined,
): Accessor<Opening> {
  const [opening, setOpening] = createSignal<Opening>(plays ? "dark" : "done");
  onSettled(() => {
    if (!plays) return;
    let over = false;
    const letGo = () => {
      over = true;
      for (const name of ENDS) window.removeEventListener(name, end, { capture: true });
    };
    const end = () => {
      letGo();
      setOpening("done");
    };
    for (const name of ENDS) window.addEventListener(name, end, { capture: true });
    const play = async () => {
      await Promise.race([document.fonts?.ready, wait(FONTS_WAIT_MS)]);
      await frames(2);
      if (over) return;
      if (still()) {
        end();
        const ground = dark();
        if (ground) fade(ground, [1, 0], { duration: STILL_FADE_MS, easing: EASE_OUT });
        return;
      }
      setOpening("lit");
      await wait(LIT_MS);
      if (!over) end();
    };
    void play();
    return letGo;
  });
  return opening;
}

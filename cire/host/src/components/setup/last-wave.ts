import type { Cloth } from "@cire/waves/cloth";
import type { GildedWave } from "@cire/waves/gilded";

import { loadGilded } from "../../lib/gilded-loader";

/** What setup does as its wave runs. */
export interface WaveEvents {
  /** In the turn the frame hides. Never destroy the wave from here. */
  onSwap: () => void;
  /** The dashboard has taken over, though gold may still be fading over it. */
  onHandover: () => void;
  onFinish: () => void;
}

/** The wave that takes setup's frame off the dashboard. */
export interface LastWave {
  /** Reads its code, and draws the wave once, unseen, when the page is next idle.
   *  Answers once the code is there or has failed, and called again after a failure
   *  it tries again. */
  load: () => Promise<void>;
  /** The button it leaves from, and where along the window it was pressed, for the
   *  wave to lean to that side: null for a key press. The button may change its
   *  width after that, as its label does. */
  aim: (button: Element, pressedX: number | null) => void;
  /** Runs it, or the fade that stands in for it. False where its code is not there
   *  or it throws: nothing of it is left then, and what `events` do is still to do. */
  run: (events: WaveEvents) => boolean;
  /** Ends it where it stands, calling nothing. */
  destroy: () => void;
}

function whenIdle(work: () => void): () => void {
  if (typeof requestIdleCallback === "function") {
    const id = requestIdleCallback(work, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }
  const id = setTimeout(work, 200);
  return () => clearTimeout(id);
}

/** The wave over `frame`, which is asked for once its code has been read. */
export function createLastWave(frame: () => HTMLElement): LastWave {
  let wave: GildedWave | null = null;
  let cloth: Cloth | undefined;
  let source: Element | null = null;
  let pressedAt: number | null = null;
  let gone = false;
  let stopPreparing = () => {};
  const drop = () => {
    stopPreparing();
    const was = wave;
    wave = null;
    was?.destroy();
  };
  const pressedX = () => {
    if (pressedAt === null || !source) return null;
    const { left, width } = source.getBoundingClientRect();
    return left + pressedAt * width;
  };
  const prepare = () => {
    try {
      wave?.prepare({ fromBehind: cloth });
    } catch {
      drop();
    }
  };
  const place = () => wave?.update({ revealed: true, source });
  return {
    load: async () => {
      try {
        const [{ GildedWave: Wave }, { CLOTH }] = await Promise.all([
          loadGilded(),
          import("@cire/waves/cloth"),
        ]);
        if (wave || gone) return;
        cloth = CLOTH;
        wave = new Wave(frame());
        place();
        stopPreparing = whenIdle(prepare);
      } catch {
        drop();
      }
    },
    aim: (button, x) => {
      const { left, width } = button.getBoundingClientRect();
      source = button;
      pressedAt = x === null ? null : (x - left) / width;
    },
    run: (events) => {
      stopPreparing();
      if (!wave) return false;
      try {
        wave.update({
          revealed: false,
          source,
          pressedX: pressedX(),
          fromBehind: cloth,
          ...events,
        });
        return true;
      } catch {
        drop();
        return false;
      }
    },
    destroy: () => {
      gone = true;
      drop();
    },
  };
}

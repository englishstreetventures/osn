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
  /** Reads its code. Answers once that is there or has failed, and called again
   *  after a failure it tries again. */
  load: () => Promise<void>;
  /** The button it leaves from. Call it as a press begins, so the wave can lean
   *  to the side pressed. */
  aim: (button: Element) => void;
  /** Runs it, or the fade that stands in for it. False, with nothing run, where
   *  its code is not there. */
  run: (events: WaveEvents) => boolean;
  /** Ends it where it stands, calling nothing. */
  destroy: () => void;
}

/** The wave over `frame`, which is asked for once its code has been read. */
export function createLastWave(frame: () => HTMLElement): LastWave {
  let wave: GildedWave | null = null;
  let source: Element | null = null;
  let gone = false;
  const place = () => wave?.update({ revealed: true, source });
  return {
    load: async () => {
      const module = await loadGilded().catch(() => null);
      if (!module || wave || gone) return;
      wave = new module.GildedWave(frame());
      place();
    },
    aim: (button) => {
      source = button;
      place();
    },
    run: (events) => {
      if (!wave) return false;
      wave.update({ revealed: false, source, ...events });
      return true;
    },
    destroy: () => {
      gone = true;
      wave?.destroy();
      wave = null;
    },
  };
}

import { vi } from "vitest";

import { GRAIN, LINEN } from "../../src/components/setup/scene/art";
import { watchTimers } from "./timers";

/** Setup's desk, watched from before it is drawn. */
export interface SceneWatch {
  /** Answers once the desk stands as it would if left alone: no timer is out, no
   *  picture is on its way, and each animation is at its end, none of them waited
   *  for in real time. */
  atRest: () => Promise<void>;
}

const runsOut = (run: Animation) =>
  run.playState !== "finished" &&
  run.timeline === document.timeline &&
  run.effect?.getComputedTiming().iterations !== Infinity;

/** Watches the timers and pictures begun from now on, until `vi.restoreAllMocks`. */
export function watchScene(): SceneWatch {
  const timers = watchTimers();
  const decode = HTMLImageElement.prototype.decode;
  const pictures = new Set<Promise<void>>();
  vi.spyOn(HTMLImageElement.prototype, "decode").mockImplementation(function (
    this: HTMLImageElement,
  ) {
    const read = decode.call(this);
    const over = read.then(
      () => void pictures.delete(over),
      () => void pictures.delete(over),
    );
    pictures.add(over);
    return read;
  });
  return {
    atRest: async () => {
      await document.fonts.ready;
      let moving: Animation[];
      do {
        // oxlint-disable-next-line no-await-in-loop
        await timers.done();
        // oxlint-disable-next-line no-await-in-loop
        await Promise.all(pictures);
        moving = document.getAnimations().filter(runsOut);
        for (const run of moving) run.finish();
      } while (moving.length > 0 || pictures.size > 0);
    },
  };
}

/** Reads the cloth's own pictures, which are drawn as backgrounds, so that the
 *  first screenshot has them. */
export async function readCloth(): Promise<void> {
  await Promise.all(
    [GRAIN, ...Object.values(LINEN)].map((src) => {
      const picture = new Image();
      picture.src = src;
      return picture.decode();
    }),
  );
}

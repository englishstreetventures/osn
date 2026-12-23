import { type Accessor, createEffect, createMemo, createSignal } from "solid-js";

import { DEFAULT_FRAME, loadFramePreview, readyPreview, type ShownFrame } from "./load";

const LATE_MS = 2000;

/** The frame the previews draw, and the saved one while its file is late. */
export interface ShownFrameState {
  /** Undefined until there is a first frame to draw. */
  readonly shown: Accessor<ShownFrame | undefined>;
  /** The saved frame's id, once its file has been out for two seconds. */
  readonly late: Accessor<string | undefined>;
}

/**
 * The frame the previews draw, following the saved one. The old frame stays
 * until the new one's file is here. The first one drawn is the default's when
 * the saved frame's file fails or is late.
 */
export function createShownFrame(savedId: Accessor<string | undefined>): ShownFrameState {
  const [shown, setShown] = createSignal<ShownFrame>();
  const [late, setLate] = createSignal<string>();
  createEffect(createMemo(savedId), (id) => {
    setLate(undefined);
    if (id === undefined) return;
    const preview = readyPreview(id);
    if (preview) {
      setShown({ id, preview });
      return;
    }
    let left = false;
    const slow = setTimeout(() => {
      setShown((was) => was ?? DEFAULT_FRAME);
      setLate(id);
    }, LATE_MS);
    const show = (next: ShownFrame) => {
      if (left) return;
      clearTimeout(slow);
      setLate(undefined);
      setShown(next);
    };
    void loadFramePreview(id).then(
      (loaded) => show({ id, preview: loaded }),
      () => show({ ...DEFAULT_FRAME, insteadOf: id }),
    );
    return () => {
      left = true;
      clearTimeout(slow);
    };
  });
  return { shown, late };
}

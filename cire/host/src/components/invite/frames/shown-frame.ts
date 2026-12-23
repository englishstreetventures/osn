import { type Accessor, createEffect, createMemo, createSignal } from "solid-js";

import { DEFAULT_FRAME, loadFramePreview, readyPreview, type ShownFrame } from "./load";

const FIRST_WAIT_MS = 2000;

/**
 * The frame the previews draw, following the saved one. The old frame stays
 * until the new one's file is here. Undefined until there is a first one to
 * draw, which is the default's when the saved frame's file fails or is slow.
 */
export function createShownFrame(
  savedId: Accessor<string | undefined>,
): Accessor<ShownFrame | undefined> {
  const [shown, setShown] = createSignal<ShownFrame>();
  createEffect(createMemo(savedId), (id) => {
    if (id === undefined) return;
    const preview = readyPreview(id);
    if (preview) {
      setShown({ id, preview });
      return;
    }
    let left = false;
    const slow = setTimeout(() => setShown((was) => was ?? DEFAULT_FRAME), FIRST_WAIT_MS);
    const show = (next: ShownFrame) => {
      clearTimeout(slow);
      if (!left) setShown(next);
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
  return shown;
}

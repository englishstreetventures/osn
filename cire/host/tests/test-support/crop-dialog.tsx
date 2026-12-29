import { fireEvent, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";

import type ImageCropModal from "../../src/components/ImageCropModal";

export const CROP = { x: 0.1, y: 0.2, w: 0.5, h: 0.4 };
/** A box another host drew. */
export const THEIRS = { x: 0.6, y: 0, w: 0.3, h: 1 };

const NAME = "Frame the image";
const OPEN = { name: NAME, hidden: true };

/**
 * Stands in for the crop dialog where the page around it is under test. As the
 * real one does, it closes after any answer and stays open on a throw.
 */
export function cropDialogMock() {
  const [thrown, setThrown] = createSignal(false);
  const send = (save: () => Promise<unknown>, close: () => void) =>
    void save().then(close, () => setThrown(true));
  return {
    default: (props: Parameters<typeof ImageCropModal>[0]) => (
      <dialog
        open
        aria-label={NAME}
        data-image={props.imageUrl}
        data-slot={props.slot}
        data-thrown={thrown() ? "" : undefined}
      >
        <button type="button" onClick={() => send(() => props.onSave(CROP), props.onClose)}>
          Save crop
        </button>
        <button type="button" onClick={() => send(() => props.onReset(), props.onClose)}>
          Reset to full image
        </button>
        <button type="button" onClick={() => props.onClose()}>
          Cancel
        </button>
      </dialog>
    ),
  };
}

export const cropDialog = () => screen.findByRole("dialog", OPEN);

export const pressCrop = (name: string) =>
  fireEvent.click(
    within(screen.getByRole("dialog", OPEN)).getByRole("button", { name, hidden: true }),
  );

export const dialogGone = () =>
  waitFor(() => {
    if (screen.queryByRole("dialog", OPEN)) throw new Error("the dialog is still open");
  });

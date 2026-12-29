import { type Accessor, createSignal, flush } from "solid-js";

/**
 * What became of a crop the API took a decision on: stored, or refused because
 * the photo it was drawn on is no longer the one there.
 */
export type CropOutcome = "saved" | "image-changed";

/** What the photo's own field says once the dialog of a refused crop has closed. */
export const PHOTO_CHANGED =
  "Someone changed this photo while you were cropping it, so nothing was saved.";

/** The `v` of a photo's URL, which names the photo to the API's crop routes. */
export function imageVersionOf(imageUrl: string): string | undefined {
  return new URL(imageUrl, location.origin).searchParams.get("v") ?? undefined;
}

/** Whether a crop route refused a crop because its photo was changed meanwhile. */
export function isImageChanged(res: Response, body: { reason?: string }): boolean {
  return res.status === 409 && body.reason === "image_changed";
}

/** A crop dialog, the photo it opened on and what became of that photo's crop. */
export interface CropSession<Photo> {
  /** The photo the open dialog is on, or null while it is closed. */
  open: Accessor<Photo | null>;
  /** Whether the photo was found changed. True only once the dialog has closed,
   *  since a live region behind an open modal is not read out. */
  changed: Accessor<boolean>;
  start: (photo: Photo) => void;
  /** Watches a save, for what `close` says of it. */
  watch: (save: Promise<CropOutcome>) => Promise<CropOutcome>;
  /** Closes the dialog, and answers whether its photo had been changed. */
  close: () => boolean;
  clearChanged: () => void;
}

/**
 * Brings what the field says of a changed photo into view, with the picker's row
 * above it: the words come by themselves, and the photo over them may have grown.
 * With no photo left, the button that opened the dialog is gone too, and focus
 * goes to the picker.
 */
export function showPhotoChanged(field: {
  picker: HTMLElement | undefined;
  words: () => HTMLElement | undefined;
  hasPhoto: () => boolean;
}): void {
  flush();
  if (!field.hasPhoto()) field.picker?.focus({ preventScroll: true });
  field.picker?.scrollIntoView?.({ block: "nearest" });
  field.words()?.scrollIntoView?.({ block: "nearest" });
}

/**
 * The dialog keeps the photo it opened on whatever is read behind it, so a save
 * names the one the box was drawn on.
 */
export function createCropSession<Photo extends object>(): CropSession<Photo> {
  const [open, setOpen] = createSignal<Photo | null>(null);
  const [changed, setChanged] = createSignal(false);
  let refused = false;
  return {
    open,
    changed,
    start: (photo) => {
      refused = false;
      setChanged(false);
      setOpen(() => photo);
    },
    watch: async (save) => {
      const outcome = await save;
      refused = outcome === "image-changed";
      return outcome;
    },
    close: () => {
      setOpen(null);
      setChanged(refused);
      return refused;
    },
    clearChanged: () => setChanged(false),
  };
}

import Button from "@cire/ui/button";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Cropper } from "cropperjs";
import type { CropperImage, CropperSelection } from "cropperjs";
import { createSignal, For, onCleanup, onSettled, Show } from "solid-js";

import {
  ASPECT_PRESETS,
  type AspectPresetId,
  type Box,
  boxWithinBounds,
  type CropSlot,
  fitAspectBox,
  type ImageCrop,
  presetAspectRatio,
  presetForCrop,
} from "../lib/image-crop";
import { haptic } from "../lib/touch-feedback";
/**
 * Drag/resize/zoom crop editor over an uploaded invite image, wrapping the
 * battle-tested vanilla Cropper.js (per the repo's "prefer existing libraries"
 * rule — we never hand-roll the crop interaction).
 *
 * Cropper.js v2 is a ground-up rewrite: instead of v1's single `new Cropper(img)`
 * imperative class it ships native Web Components (`<cropper-canvas>`,
 * `<cropper-image>`, `<cropper-selection>`, `<cropper-handle>`…). The default
 * `Cropper` wrapper class still takes the `<img>` element, but it now hides that
 * `<img>` and injects a `<cropper-canvas>` template beside it; we read the live
 * elements back via `getCropperImage()` / `getCropperSelection()`. There is no
 * separate `cropper.css` in v2 — every component styles itself inside its own
 * Shadow DOM — so the old `import "cropperjs/dist/cropper.css"` is gone.
 *
 * The organiser picks an aspect ratio from a small set of presets (Original /
 * 16:9 / 3:2 / 4:3 / 1:1 / 4:5 / Free); selecting one re-locks the crop selection
 * to that ratio. On save we capture the image's NATURAL pixel dimensions
 * alongside the normalised `{x,y,w,h}` rectangle, so the guest site can render the
 * crop at its true pixel aspect — UNIFORMLY scaled, never stretched (the
 * distortion fix).
 *
 * Lifecycle: on mount we attach Cropper to the `<img>` ref and hook the
 * selection's cancellable `change` event to keep the box INSIDE the displayed
 * image (v2 dropped v1's built-in containment — unconstrained, the box roams
 * the letterbox background and the out-of-image area clamps away on save).
 * That check runs on every pointer move of a drag, so it reads image bounds the
 * editor already holds and never measures the layout: they are worked out from
 * the image's natural size and transform matrix, and recomputed whenever the
 * image pans or zooms (its `transform` event) and when the window resizes.
 * cropperjs centres the image as it loads, by a distance it measures on screen
 * and applies inside the dialog. While the dialog is still scaling open that
 * distance comes up short, so `centreImage` sets the image's place again from
 * the stage's laid-out size, which no scale changes.
 * Once the image is sized and centred we seed the saved crop's box
 * (and its preset), or — with no saved crop — fit the box over the displayed
 * image, because v2's `initial-coverage` covers the canvas, not the image.
 * Save derives the crop rectangle from the live geometry — the displayed
 * `<cropper-image>` bounding box vs the `<cropper-selection>` bounding box give
 * the same 0..1 source fractions v1's `getData(true)` produced
 * (selection-over-image fractions are resolution-independent), and
 * `naturalWidth/Height` give `natW`/`natH`. Reset
 * clears back to the full-frame default (`crop: null`). Both delegate the network
 * call to the parent. On cleanup we remove every listener we added and
 * `destroy()` the cropper (removes the canvas, restores the `<img>`).
 */
export interface ImageCropModalProps {
  /** Absolute image URL to crop (already API-origin-prefixed). */
  imageUrl: string;
  slot: CropSlot;
  /** The currently-saved crop, shown as the initial box. Null ⇒ start full-frame. */
  initialCrop: ImageCrop | null;
  /** Persist a crop rectangle. Resolves to keep the modal open on failure. */
  onSave: (crop: ImageCrop) => Promise<void>;
  /** Reset to the full image (clears the stored crop). */
  onReset: () => Promise<void>;
  onClose: () => void;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(1, Math.max(0, n));
}

export default function ImageCropModal(props: ImageCropModalProps) {
  let imgEl: HTMLImageElement | undefined;
  let cropper: Cropper | undefined;
  const [busy, setBusy] = createSignal(false);
  const [open, setOpen] = createSignal(true);
  const dismiss = () => {
    if (!open() || busy()) return;
    haptic("dismiss");
    setOpen(false);
  };
  const [error, setError] = createSignal<string | null>(null);
  const [preset, setPreset] = createSignal<AspectPresetId>(
    presetForCrop(props.initialCrop, props.slot),
  );

  function selection(): CropperSelection | undefined {
    return cropper?.getCropperSelection() ?? undefined;
  }

  function cropperImage(): CropperImage | undefined {
    return cropper?.getCropperImage() ?? undefined;
  }

  function imageBoxFor(picture: HTMLImageElement, matrix: readonly number[]): Box | undefined {
    const width = picture.naturalWidth;
    const height = picture.naturalHeight;
    if (width <= 0 || height <= 0) return undefined;
    const [a, , , d, e, f] = matrix;
    return {
      x: width / 2 + e - (a * width) / 2,
      y: height / 2 + f - (d * height) / 2,
      w: a * width,
      h: d * height,
    };
  }

  let imageBounds: Box | undefined;

  const EDGE_EPS = 1;

  function onSelectionChange(e: Event) {
    const detail = (e as CustomEvent<{ x: number; y: number; width: number; height: number }>)
      .detail;
    const bounds = imageBounds;
    if (!detail || !bounds) return;
    const box: Box = { x: detail.x, y: detail.y, w: detail.width, h: detail.height };
    if (!boxWithinBounds(box, bounds, EDGE_EPS)) {
      e.preventDefault();
    }
  }

  function applyAspectRatio(ratio: number) {
    const sel = selection();
    if (!sel) return;
    sel.aspectRatio = ratio;
    const bounds = imageBounds;
    if (Number.isFinite(ratio) && bounds) {
      const centreX = sel.width > 0 ? sel.x + sel.width / 2 : undefined;
      const centreY = sel.height > 0 ? sel.y + sel.height / 2 : undefined;
      const box = fitAspectBox(bounds, ratio, centreX, centreY);
      sel.$change(box.x, box.y, box.w, box.h, ratio, true);
    }
    sel.$render();
  }

  function fitSelectionToImage(ratio: number) {
    const sel = selection();
    const bounds = imageBounds;
    if (!sel || !bounds) return;
    const box = Number.isFinite(ratio) ? fitAspectBox(bounds, ratio) : bounds;
    sel.$change(box.x, box.y, box.w, box.h, Number.NaN, true);
    sel.$render();
  }

  onSettled(() => {
    const el = imgEl;
    if (!el) return;
    cropper = new Cropper(el, {
      template: `<cropper-canvas background style="width:100%;height:100%">
        <cropper-image scalable translatable></cropper-image>
        <cropper-shade hidden aria-hidden="true"></cropper-shade>
        <cropper-handle action="select" plain></cropper-handle>
        <cropper-selection movable resizable outlined>
          <cropper-grid covered aria-hidden="true"></cropper-grid>
          <cropper-crosshair centered aria-hidden="true"></cropper-crosshair>
          <cropper-handle action="move" theme-color="rgba(255,255,255,0.35)"></cropper-handle>
          <cropper-handle action="n-resize"></cropper-handle>
          <cropper-handle action="e-resize"></cropper-handle>
          <cropper-handle action="s-resize"></cropper-handle>
          <cropper-handle action="w-resize"></cropper-handle>
          <cropper-handle action="ne-resize"></cropper-handle>
          <cropper-handle action="nw-resize"></cropper-handle>
          <cropper-handle action="se-resize"></cropper-handle>
          <cropper-handle action="sw-resize"></cropper-handle>
        </cropper-selection>
      </cropper-canvas>`,
    });

    const sel = selection();
    const img = cropperImage();
    if (sel) {
      sel.aspectRatio = presetAspectRatio(preset(), props.slot);
      sel.addEventListener("change", onSelectionChange);
    }
    const unlistenSelection = () => sel?.removeEventListener("change", onSelectionChange);
    if (!img) return unlistenSelection;

    const refreshImageBounds = () => {
      imageBounds = imageBoxFor(img.$image, img.$getTransform()) ?? imageBounds;
    };

    const onImageTransform = (e: Event) => {
      const { matrix } = (e as CustomEvent<{ matrix: number[] }>).detail;
      imageBounds = imageBoxFor(img.$image, matrix) ?? imageBounds;
    };

    const centreImage = () => {
      const stage = cropper?.getCropperCanvas();
      if (!stage) return;
      const { naturalWidth, naturalHeight } = img.$image;
      const [a, b, c, d] = img.$getTransform();
      const x = (stage.clientWidth - naturalWidth) / 2;
      const y = (stage.clientHeight - naturalHeight) / 2;
      img.$setTransform(a, b, c, d, x, y);
    };

    const openSelection = () => {
      centreImage();
      refreshImageBounds();
      if (props.initialCrop) {
        seedInitialCrop();
      } else {
        fitSelectionToImage(presetAspectRatio(preset(), props.slot));
      }
    };
    img.$image.addEventListener("load", openSelection, { once: true });
    img.addEventListener("transform", onImageTransform);
    window.addEventListener("resize", refreshImageBounds);
    return () => {
      unlistenSelection();
      window.removeEventListener("resize", refreshImageBounds);
      img.removeEventListener("transform", onImageTransform);
      img.$image.removeEventListener("load", openSelection);
    };
  });

  function seedInitialCrop() {
    const c = props.initialCrop;
    const sel = selection();
    const bounds = imageBounds;
    if (!c || !sel || !bounds) return;
    const x = bounds.x + c.x * bounds.w;
    const y = bounds.y + c.y * bounds.h;
    const width = c.w * bounds.w;
    const height = c.h * bounds.h;
    sel.$change(x, y, width, height, Number.NaN, true);
    sel.$render();
  }

  onCleanup(() => {
    cropper?.destroy();
    cropper = undefined;
  });

  function choosePreset(id: AspectPresetId) {
    setPreset(id);
    haptic("step");
    applyAspectRatio(presetAspectRatio(id, props.slot));
  }

  async function handleSave() {
    const sel = selection();
    const img = cropperImage();
    const canvas = cropper?.getCropperCanvas();
    if (!sel || !img || !canvas) return;
    setError(null);
    const naturalW = img.$image.naturalWidth || 0;
    const naturalH = img.$image.naturalHeight || 0;
    if (naturalW <= 0 || naturalH <= 0) {
      setError("Could not read the image size — try re-uploading.");
      return;
    }
    const imgRect = img.getBoundingClientRect();
    const selRect = sel.getBoundingClientRect();
    if (imgRect.width <= 0 || imgRect.height <= 0) {
      setError("Could not read the image size — try re-uploading.");
      return;
    }
    const crop: ImageCrop = {
      x: clamp01((selRect.left - imgRect.left) / imgRect.width),
      y: clamp01((selRect.top - imgRect.top) / imgRect.height),
      w: clamp01(selRect.width / imgRect.width),
      h: clamp01(selRect.height / imgRect.height),
      natW: naturalW,
      natH: naturalH,
    };
    if (crop.x + crop.w > 1) crop.w = 1 - crop.x;
    if (crop.y + crop.h > 1) crop.h = 1 - crop.y;
    setBusy(true);
    try {
      await props.onSave(crop);
      haptic("commit");
      setOpen(false);
    } catch {
      haptic("reject");
      setError("Could not save the crop. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReset() {
    setError(null);
    setBusy(true);
    try {
      await props.onReset();
      haptic("commit");
      setOpen(false);
    } catch {
      haptic("reject");
      setError("Could not reset the crop. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open()}
      onClose={dismiss}
      afterClose={props.onClose}
      dismissable={!busy()}
      label="Crop image"
      class="flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 overflow-auto"
    >
      <header class="flex flex-col gap-1">
        <h3 class="font-display text-text text-ui-lg font-light">Frame the image</h3>
        <p class="font-body text-text-muted text-ui-sm">
          Drag to pan, drag a corner to zoom, and pick a shape below. The invite shows this frame,
          never stretched. Anyone who opens the image itself still sees all of it, so upload an
          edited copy if something must not be seen.
        </p>
      </header>

      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <div class="flex flex-col gap-1.5">
        <span class="font-body text-text-muted text-ui-xs tracking-ui-wider uppercase">Shape</span>
        {/* oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- not `<fieldset>`: its border and padding would change the layout; this only names the buttons as a set */}
        <div role="group" aria-label="Crop aspect ratio" class="flex flex-wrap gap-1.5">
          <For each={ASPECT_PRESETS}>
            {(p) => (
              <Button
                variant="glass"
                size="sm"
                type="button"
                aria-pressed={preset() === p.id ? "true" : "false"}
                disabled={busy()}
                onClick={() => choosePreset(p.id)}
              >
                {p.label}
              </Button>
            )}
          </For>
        </div>
      </div>

      <div class="bg-surface rounded-ui-field h-[55vh] min-h-25 overflow-hidden">
        <img
          ref={imgEl}
          src={props.imageUrl}
          alt="Region selected for the invite"
          class="block max-w-full"
        />
      </div>

      <div class="flex flex-wrap items-center justify-between gap-3">
        <Button variant="subtle" type="button" onClick={() => void handleReset()} disabled={busy()}>
          Reset to full image
        </Button>
        <div class="flex items-center gap-3 max-[20rem]:flex-wrap">
          <Button variant="quiet" onClick={dismiss} disabled={busy()}>
            Cancel
          </Button>
          <Button variant="primary" onClick={() => void handleSave()} disabled={busy()}>
            {busy() ? "Saving…" : "Save crop"}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

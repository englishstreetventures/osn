import Button from "@cire/ui/button";
import Eyebrow from "@cire/ui/eyebrow";
import { Modal } from "@shared/ui/ui/modal";
import { Notice } from "@shared/ui/ui/notice";
import { Cropper } from "cropperjs";
import type { CropperImage, CropperSelection } from "cropperjs";
import { createSignal, createUniqueId, flush, For, onCleanup, onSettled, Show } from "solid-js";

import type { CropOutcome } from "../lib/crop-save";
import {
  ASPECT_PRESETS,
  type AspectPresetId,
  type Box,
  boxWithinBounds,
  type CropSlot,
  fitAspectBox,
  type ImageCrop,
  moveBox,
  presetAspectRatio,
  presetForCrop,
  resizeBox,
  shiftIntoView,
  zoomImage,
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
 * the letterbox background). A zoom moves the image under a box that stays put,
 * so the box can still end up past an edge: it may then move back, and no
 * further out, and Save stores only the part of it that is on the image. With
 * none of it there Save stores nothing and says so.
 * That check runs on every pointer move of a drag, so it reads image bounds the
 * editor already holds and never measures the layout: they are worked out from
 * the image's natural size and transform matrix, and recomputed whenever the
 * image moves or zooms (its `transform` event).
 * cropperjs centres the image as it loads, by a distance it measures on screen
 * and applies inside the dialog. While the dialog is still scaling open that
 * distance comes up short, so `fitImage` sizes and centres the image itself from
 * the stage's laid-out size, which no scale changes.
 * Once the image is in place we seed the saved crop's box
 * (and its preset), or — with no saved crop — fit the box over the displayed
 * image, because v2's `initial-coverage` covers the canvas, not the image.
 * When the stage changes size — a turned phone, a resized window — the image is
 * fitted whole and centred again, which drops any zoom, and the box goes back
 * over the same part of it. A box wholly off the image has no such part: a new
 * width gives it a fresh box in the chosen shape, and a new height alone, as when
 * the error notice appears, leaves image and box where they are. A change during a
 * drag waits until the drag ends. The line that names the keys, when a first key
 * brings it, takes its room at once, so that key acts on the stage it leaves.
 * Save and that refit read one rectangle, the box as 0..1 fractions of the image
 * (`boxOnImage`), which holds at any size: the selection is `precise`, since a
 * box rounded to whole pixels would drift on a small stage.
 * `naturalWidth/Height` give `natW`/`natH`.
 * The box takes the focus, by Tab or by a press on the stage, and answers the keyboard
 * itself: arrows move it, Shift with an arrow resizes it, plus and minus zoom the
 * image under it. cropperjs's `keyboard` mode stays off: it listens on the whole
 * document, wherever the focus is, and Delete clears the box. Key moves stop on the
 * image's edges, and over a zoomed image they pan it so the box stays on the stage.
 * A status line says where the box stands once the keys come up, and empties when
 * anything else changes the crop. The focus ring waits for a key (`data-keys`):
 * after a press on the stage `:focus-visible` depends on whether the last focus was
 * ringed. The stage keeps its own colours in a contrast theme, which would paint
 * the shade solid over the picture.
 * Reset clears back to the full-frame default (`crop: null`). Both delegate the network
 * call to the parent. On cleanup we remove every listener we added and
 * `destroy()` the cropper (removes the canvas, restores the `<img>`).
 */
export interface ImageCropModalProps {
  /** Absolute image URL to crop (already API-origin-prefixed). */
  imageUrl: string;
  slot: CropSlot;
  /** The currently-saved crop, shown as the initial box. Null ⇒ start full-frame. */
  initialCrop: ImageCrop | null;
  /** Persist a crop rectangle. The modal closes on either outcome and stays open on a throw. */
  onSave: (crop: ImageCrop) => Promise<CropOutcome>;
  /** Reset to the full image (clears the stored crop). Closes and stays open as `onSave` does. */
  onReset: () => Promise<CropOutcome>;
  onClose: () => void;
}

const HERO_WORDS =
  "The invite keeps the middle of this frame in view. Other screens can show more around it or trim its edges. A shared link's preview can show the whole photo.";
const CAPPED_WORDS =
  "The invite shows this frame, never stretched, and may trim its top or bottom.";

const SLOT_WORDS = {
  hero: HERO_WORDS,
  "hero-mobile": HERO_WORDS,
  story: CAPPED_WORDS,
  event: CAPPED_WORDS,
  footer: "The invite shows this frame, never stretched.",
} as const satisfies Readonly<Record<CropSlot, string>>;

const KEY_STEP = 5;
const SAY_AFTER_MS = 400;

const ARROWS = new Map([
  ["ArrowLeft", { x: -KEY_STEP, y: 0 }],
  ["ArrowRight", { x: KEY_STEP, y: 0 }],
  ["ArrowUp", { x: 0, y: -KEY_STEP }],
  ["ArrowDown", { x: 0, y: KEY_STEP }],
]);
const ZOOM_KEYS = new Map([
  ["+", true],
  ["=", true],
  ["-", false],
  ["_", false],
]);

const BOX_FOCUS =
  "focus-visible:outline-1 focus-visible:outline-offset-0 focus-visible:outline-(--theme-color) data-keys:outline-none data-keys:after:pointer-events-none data-keys:after:absolute data-keys:after:inset-0 " +
  "data-keys:after:outline-2 data-keys:after:-outline-offset-3 data-keys:after:outline-focus data-keys:after:shadow-[inset_0_0_0_4px_var(--bg)] " +
  "forced-colors:data-keys:after:outline-[CanvasText] forced-colors:data-keys:after:shadow-[inset_0_0_0_4px_Canvas]";

const percent = (part: number) => `${Math.round(part * 100)}%`;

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
  const titleId = createUniqueId();
  const keysId = createUniqueId();
  const [usesKeys, setUsesKeys] = createSignal(false);
  const [spoken, setSpoken] = createSignal("");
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
  let placingByKeys = false;
  let fitted = { width: 0, height: 0 };
  let acting = false;

  const EDGE_EPS = 1;

  function boxOnImage(): Box | undefined {
    const sel = selection();
    const bounds = imageBounds;
    if (!sel || !bounds || bounds.w <= 0 || bounds.h <= 0) return undefined;
    const x = clamp01((sel.x - bounds.x) / bounds.w);
    const y = clamp01((sel.y - bounds.y) / bounds.h);
    const right = clamp01((sel.x + sel.width - bounds.x) / bounds.w);
    const bottom = clamp01((sel.y + sel.height - bounds.y) / bounds.h);
    return { x, y, w: right - x, h: bottom - y };
  }

  const isEmpty = (part: Readonly<Box>) => part.w <= 0 || part.h <= 0;

  function placeBox(part: Readonly<Box>) {
    const sel = selection();
    const bounds = imageBounds;
    if (!sel || !bounds) return;
    const x = bounds.x + part.x * bounds.w;
    const y = bounds.y + part.y * bounds.h;
    sel.$change(x, y, part.w * bounds.w, part.h * bounds.h, Number.NaN, true);
    sel.$render();
  }

  function onSelectionChange(e: Event) {
    const detail = (e as CustomEvent<{ x: number; y: number; width: number; height: number }>)
      .detail;
    const sel = selection();
    const bounds = imageBounds;
    if (placingByKeys) return;
    hush();
    if (!detail || !sel || !bounds) return;
    const box: Box = { x: detail.x, y: detail.y, w: detail.width, h: detail.height };
    const from: Box = { x: sel.x, y: sel.y, w: sel.width, h: sel.height };
    if (!boxWithinBounds(box, bounds, EDGE_EPS, from)) {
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

  function placeImage(img: CropperImage, bounds: Box) {
    const { naturalWidth, naturalHeight } = img.$image;
    const scale = bounds.w / naturalWidth;
    const x = bounds.x + (bounds.w - naturalWidth) / 2;
    const y = bounds.y + (bounds.h - naturalHeight) / 2;
    img.$setTransform(scale, 0, 0, scale, x, y);
  }

  function whereBoxIs(): string {
    const part = boxOnImage();
    if (!part) return "";
    if (isEmpty(part)) return "Off the image.";
    return `${percent(part.x)} from the left, ${percent(part.y)} from the top, ${percent(part.w)} wide, ${percent(part.h)} tall.`;
  }

  let saying: ReturnType<typeof setTimeout> | undefined;

  function hush() {
    clearTimeout(saying);
    setSpoken("");
  }

  function sayWhere() {
    hush();
    saying = setTimeout(() => setSpoken(whereBoxIs()), SAY_AFTER_MS);
  }

  function answerKeys(
    sel: CropperSelection,
    img: CropperImage,
    stage: HTMLElement,
    fitAgain: () => void,
  ): () => void {
    const box = (): Box => ({ x: sel.x, y: sel.y, w: sel.width, h: sel.height });
    const stageSize = () => ({ w: stage.clientWidth, h: stage.clientHeight });

    const byKeys = (place: () => void) => {
      placingByKeys = true;
      place();
      placingByKeys = false;
    };

    const showBox = (to: Box, bounds: Box) => {
      const by = shiftIntoView(to, stageSize());
      const [x, y] = [bounds.x + by.x, bounds.y + by.y];
      byKeys(() => {
        if (x !== imageBounds?.x || y !== imageBounds.y) placeImage(img, { ...bounds, x, y });
        sel.$change(to.x + by.x, to.y + by.y, to.w, to.h, Number.NaN, true);
      });
    };

    const enterKeyMode = () => {
      sel.toggleAttribute("data-keys", true);
      if (usesKeys()) return;
      setUsesKeys(true);
      flush();
      const height = stage.clientHeight;
      const bounds = imageBounds;
      if (!bounds || height === fitted.height) return;
      const whole = fitAspectBox(
        { x: 0, y: 0, w: fitted.width, h: fitted.height },
        bounds.w / bounds.h,
      );
      if (bounds.w <= whole.w + EDGE_EPS) {
        fitAgain();
        return;
      }
      const down = (height - fitted.height) / 2;
      fitted = { ...fitted, height };
      showBox({ ...box(), y: sel.y + down }, { ...bounds, y: bounds.y + down });
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey) return;
      enterKeyMode();
      const bounds = imageBounds;
      const by = ARROWS.get(e.key);
      const into = ZOOM_KEYS.get(e.key);
      if (!bounds || (!by && into === undefined)) return;
      e.preventDefault();
      hush();
      if (into !== undefined) {
        byKeys(() => placeImage(img, zoomImage(bounds, into, box(), stageSize())));
      } else if (!e.shiftKey) showBox(moveBox(box(), by!, bounds), bounds);
      else showBox(resizeBox(box(), by!, sel.aspectRatio, bounds, stageSize()), bounds);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (ARROWS.has(e.key) || ZOOM_KEYS.has(e.key)) sayWhere();
    };

    let focusingByPress = false;
    const onPress = () => {
      if (document.activeElement === sel) return;
      focusingByPress = true;
      sel.focus({ preventScroll: true });
      focusingByPress = false;
    };
    const onFocus = () => {
      if (focusingByPress) return;
      if (sel.matches(":focus-visible")) {
        enterKeyMode();
        if (imageBounds) showBox(box(), imageBounds);
      }
      sayWhere();
    };
    const onBlur = () => {
      hush();
      sel.removeAttribute("data-keys");
    };

    sel.addEventListener("keydown", onKeyDown);
    sel.addEventListener("keyup", onKeyUp);
    sel.addEventListener("focus", onFocus);
    sel.addEventListener("blur", onBlur);
    stage.addEventListener("actionstart", onPress);
    return () => {
      clearTimeout(saying);
      sel.removeEventListener("keydown", onKeyDown);
      sel.removeEventListener("keyup", onKeyUp);
      sel.removeEventListener("focus", onFocus);
      sel.removeEventListener("blur", onBlur);
      stage.removeEventListener("actionstart", onPress);
    };
  }

  onSettled(() => {
    const el = imgEl;
    if (!el) return;
    cropper = new Cropper(el, {
      template: `<cropper-canvas background style="width:100%;height:100%;overflow:clip;forced-color-adjust:none">
        <cropper-image scalable translatable></cropper-image>
        <cropper-shade hidden aria-hidden="true"></cropper-shade>
        <cropper-handle action="select" plain></cropper-handle>
        <cropper-selection movable resizable outlined precise tabindex="0" role="application" aria-label="Crop box" aria-describedby="${keysId}" class="${BOX_FOCUS}">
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
    const stage = cropper.getCropperCanvas();
    if (sel) {
      sel.aspectRatio = presetAspectRatio(preset(), props.slot);
      sel.addEventListener("change", onSelectionChange);
    }
    const unlistenSelection = () => sel?.removeEventListener("change", onSelectionChange);
    if (!sel || !img || !stage) return unlistenSelection;

    const onImageTransform = (e: Event) => {
      const { matrix } = (e as CustomEvent<{ matrix: number[] }>).detail;
      imageBounds = imageBoxFor(img.$image, matrix) ?? imageBounds;
      if (!placingByKeys) hush();
    };

    const fitImage = () => {
      const { clientWidth: width, clientHeight: height } = stage;
      const { naturalWidth, naturalHeight } = img.$image;
      fitted = { width, height };
      placeImage(
        img,
        fitAspectBox({ x: 0, y: 0, w: width, h: height }, naturalWidth / naturalHeight),
      );
    };

    const openFresh = () => {
      fitImage();
      fitSelectionToImage(presetAspectRatio(preset(), props.slot));
    };

    const openSelection = () => {
      if (props.initialCrop) {
        fitImage();
        placeBox(props.initialCrop);
      } else {
        openFresh();
      }
    };

    const fitAgain = () => {
      const part = boxOnImage();
      if (!part) return;
      if (!isEmpty(part)) {
        fitImage();
        placeBox(part);
      } else if (stage.clientWidth !== fitted.width) {
        openFresh();
      }
    };

    const refit = () => {
      const { clientWidth: width, clientHeight: height } = stage;
      if (acting || fitted.width === 0 || width === 0) return;
      if (width !== fitted.width || height !== fitted.height) fitAgain();
    };

    const unlistenKeys = answerKeys(sel, img, stage, fitAgain);

    const onActionStart = (e: Event) => {
      acting = (e as CustomEvent<{ action: string }>).detail.action !== "none";
    };
    const onActionEnd = () => {
      acting = false;
      refit();
    };

    const resized = new ResizeObserver(refit);
    resized.observe(stage);
    img.$image.addEventListener("load", openSelection, { once: true });
    img.addEventListener("transform", onImageTransform);
    stage.addEventListener("actionstart", onActionStart);
    stage.addEventListener("actionend", onActionEnd);
    return () => {
      unlistenSelection();
      unlistenKeys();
      resized.disconnect();
      stage.removeEventListener("actionstart", onActionStart);
      stage.removeEventListener("actionend", onActionEnd);
      img.removeEventListener("transform", onImageTransform);
      img.$image.removeEventListener("load", openSelection);
    };
  });

  onCleanup(() => {
    cropper?.destroy();
    cropper = undefined;
  });

  function choosePreset(id: AspectPresetId) {
    setPreset(id);
    haptic("step");
    applyAspectRatio(presetAspectRatio(id, props.slot));
  }

  function closeOn(outcome: CropOutcome) {
    haptic(outcome === "saved" ? "commit" : "reject");
    setOpen(false);
  }

  async function handleSave() {
    const img = cropperImage();
    if (!img) return;
    setError(null);
    const part = boxOnImage();
    if (!part) {
      setError("Could not read the image size — try re-uploading.");
      return;
    }
    if (isEmpty(part)) {
      setError("Move the box onto the image, then save.");
      return;
    }
    const { naturalWidth: natW, naturalHeight: natH } = img.$image;
    const crop: ImageCrop = { ...part, natW, natH };
    setBusy(true);
    try {
      closeOn(await props.onSave(crop));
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
      closeOn(await props.onReset());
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
      labelledBy={titleId}
      class="flex max-h-[90vh] w-full max-w-2xl flex-col gap-4 overflow-auto"
    >
      <header class="flex flex-col gap-1">
        <h3 id={titleId} class="font-display text-text text-ui-lg font-light">
          Frame the image
        </h3>
        <p class="font-body text-text-muted text-ui-sm">
          Drag the box to move it, drag a corner to resize it, and pick a shape below. Scroll or
          pinch to zoom. {SLOT_WORDS[props.slot]} Anyone who opens the image itself still sees all
          of it, so upload an edited copy if something must not be seen.
        </p>
      </header>

      <Show when={error()}>
        <Notice tone="danger" alert>
          {error()}
        </Notice>
      </Show>

      <div class="flex flex-col gap-1.5">
        <Eyebrow as="span" tone="muted">
          Shape
        </Eyebrow>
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

      <p
        id={keysId}
        class={[
          "font-body text-text-muted text-ui-sm -mb-2.5 any-pointer-fine:block",
          { hidden: !usesKeys() },
        ]}
      >
        On the box, arrow keys move, Shift with an arrow resizes, and plus and minus zoom.
      </p>
      <output class="sr-only">{spoken()}</output>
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

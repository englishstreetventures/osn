/**
 * Organiser mirror of the guest site's `cire/invites/src/components/image-crop.ts`.
 * Same normalised crop rectangle (`{x,y,w,h}` source fractions, 0..1, plus the
 * optional captured source dims `natW`/`natH`) + the same UNIFORM background-image
 * render, so the thumbnail the organiser sees after cropping matches the guest
 * invite exactly. The organiser must never import cire/invites internals, so this is a
 * small hand-kept copy — keep the two in lockstep.
 *
 * THE DISTORTION FIX (mirrors cire/invites). The render uses a SINGLE-value
 * `background-size` so the image scales UNIFORMLY (never the old two-value
 * `Wx% Wy%` that stretched the image whenever the crop and box aspects differed).
 * The box adopts the crop's true pixel aspect via `cropAspectRatio`, so the
 * uniformly-scaled region fills it with no distortion and no letterboxing.
 *
 * The editor no longer LOCKS each slot to a single ratio — the organiser picks
 * from a few aspect presets (`ASPECT_PRESETS`), and the captured source dims make
 * the guest render exact for whatever shape they choose.
 */

export interface ImageCrop {
  x: number;
  y: number;
  w: number;
  h: number;
  /** Source image natural width in px (optional; absent on legacy crops). */
  natW?: number;
  /** Source image natural height in px (optional; absent on legacy crops). */
  natH?: number;
}

/**
 * Each customisable slot's DEFAULT crop aspect (width ÷ height) — the box the
 * editor opens on, re-framed as a sensible starting preset rather than a hard
 * lock:
 *   - `hero`        — full-viewport backdrop; a wide 16∶9 frame.
 *   - `hero-mobile` — the hero's PHONE rectangle (0046); a tall 9∶16 frame
 *                     matching the portrait viewport it targets. Not an upload
 *                     slot — the same hero image, framed a second time.
 *   - `story`       — the two-column story photo; a gentle 3∶2.
 *   - `footer`      — the closing section's image; a wide 16∶9 frame, since it
 *                     renders as a closing band spanning the guest page edge to
 *                     edge, up to the pack's events column on a display wider
 *                     than the invite needs.
 *                     Unlike the hero — whose box is the screen it fills, so the
 *                     rectangle is demoted to a focal point — this band takes
 *                     the crop's OWN aspect and shows exactly the framed region.
 *                     The preset is a starting shape, not a limit.
 *   - `event`       — the event card photo; 4∶3.
 * The guest render is exact for any chosen shape (it reads the captured dims).
 */
export const CROP_ASPECT = {
  hero: 16 / 9,
  "hero-mobile": 9 / 16,
  story: 3 / 2,
  footer: 16 / 9,
  event: 4 / 3,
} as const;

export type CropSlot = keyof typeof CROP_ASPECT;

/**
 * The aspect-ratio presets offered in the crop editor. `Original` keeps the
 * slot's default shape; `Freeform` unlocks the crop box (`aspectRatio: NaN` in
 * Cropper.js). The rest are fixed ratios. `Original`/`Freeform` resolve their
 * concrete value per-slot at use time (`presetAspectRatio`).
 */
export type AspectPresetId =
  | "original"
  | "16:9"
  | "3:2"
  | "4:3"
  | "1:1"
  | "4:5"
  | "9:16"
  | "freeform";

interface AspectPreset {
  id: AspectPresetId;
  label: string;
  /** Fixed ratio (w÷h), or null for Original (slot default) / Freeform (unlocked). */
  ratio: number | null;
}

export const ASPECT_PRESETS: readonly AspectPreset[] = [
  { id: "original", label: "Original", ratio: null },
  { id: "16:9", label: "16:9", ratio: 16 / 9 },
  { id: "3:2", label: "3:2", ratio: 3 / 2 },
  { id: "4:3", label: "4:3", ratio: 4 / 3 },
  { id: "1:1", label: "1:1", ratio: 1 },
  { id: "4:5", label: "4:5", ratio: 4 / 5 },
  { id: "9:16", label: "9:16", ratio: 9 / 16 },
  { id: "freeform", label: "Free", ratio: null },
];

/**
 * Resolve a preset to the concrete `aspectRatio` Cropper.js should lock to for a
 * slot. `Original` → the slot default; `Freeform` → `NaN` (unlocked); a fixed
 * preset → its ratio.
 */
export function presetAspectRatio(preset: AspectPresetId, slot: CropSlot): number {
  if (preset === "freeform") return Number.NaN;
  if (preset === "original") return CROP_ASPECT[slot];
  const found = ASPECT_PRESETS.find((p) => p.id === preset);
  return found?.ratio ?? CROP_ASPECT[slot];
}

/**
 * Best-effort guess of which preset a saved crop was made with, so re-opening the
 * editor restores the chosen aspect. Compares the crop's true pixel aspect (from
 * its captured dims) against each fixed preset; falls back to Freeform when none
 * matches (a custom shape) or Original when the dims are absent (legacy crop).
 */
export function presetForCrop(crop: ImageCrop | null | undefined, slot: CropSlot): AspectPresetId {
  if (!crop) return "original";
  const aspect = cropAspectRatio(crop, Number.NaN);
  if (!Number.isFinite(aspect)) return "original";
  if (Math.abs(aspect - CROP_ASPECT[slot]) < 0.02) return "original";
  for (const p of ASPECT_PRESETS) {
    if (p.ratio != null && Math.abs(aspect - p.ratio) < 0.02) return p.id;
  }
  return "freeform";
}

/** An axis-aligned rectangle in some pixel space (canvas coords in the editor). */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The largest `ratio`-locked box that fits inside `bounds`, centred on
 * (`cx`,`cy`) (defaults to the bounds' centre) and clamped fully inside. A
 * non-finite / non-positive ratio returns the whole bounds (freeform).
 *
 * Used by the crop editor to fit the selection to the DISPLAYED IMAGE: Cropper
 * v2's `initial-coverage` covers the whole canvas — not the image — so a
 * letterboxed image needs an explicit image-fitted box or the selection starts
 * overflowing onto the background (v1's `autoCropArea: 1` did this for us).
 */
export function fitAspectBox(bounds: Box, ratio: number, cx?: number, cy?: number): Box {
  let w = bounds.w;
  let h = bounds.h;
  if (Number.isFinite(ratio) && ratio > 0) {
    h = w / ratio;
    if (h > bounds.h) {
      h = bounds.h;
      w = h * ratio;
    }
  }
  const centreX = cx ?? bounds.x + bounds.w / 2;
  const centreY = cy ?? bounds.y + bounds.h / 2;
  const x = Math.min(Math.max(centreX - w / 2, bounds.x), bounds.x + bounds.w - w);
  const y = Math.min(Math.max(centreY - h / 2, bounds.y), bounds.y + bounds.h - h);
  return { x, y, w, h };
}

/**
 * Whether `box` may stand where it is asked to: inside `bounds`, allowing `eps`
 * px of slack per edge, or at least no further past any edge than `from`, the
 * box as it stands. The crop editor's containment check. The slack is there
 * because a box fitted to the image's own edge can land a fraction of a pixel
 * outside the worked-out bounds; `from` lets a box that a zoom left off the image
 * be dragged back over many small moves.
 */
export function boxWithinBounds(box: Box, bounds: Box, eps: number, from: Box = bounds): boolean {
  return (
    box.x >= Math.min(bounds.x - eps, from.x) &&
    box.y >= Math.min(bounds.y - eps, from.y) &&
    box.x + box.w <= Math.max(bounds.x + bounds.w + eps, from.x + from.w) &&
    box.y + box.h <= Math.max(bounds.y + bounds.h + eps, from.y + from.h)
  );
}

/** A distance in px along each axis, right and down. */
export interface Offset {
  x: number;
  y: number;
}

/** A width and a height in px. */
export interface Size {
  w: number;
  h: number;
}

/** The shortest side, in px, a key shrinks a crop box to: still seen, still grabbed. */
export const MIN_BOX_SIDE = 24;

const ZOOM_STEP = 1.1;
const MAX_ZOOM = 5;

function step(from: number, by: number, least: number, most: number): number {
  return by > 0
    ? Math.max(from, Math.min(from + by, most))
    : Math.min(from, Math.max(from + by, least));
}

const clamp = (n: number, least: number, most: number) => Math.max(least, Math.min(n, most));

/**
 * `box` moved `by` px, stopping on the edges of `image`. A box already past an
 * edge may come back, and goes no further out.
 */
export function moveBox(box: Box, by: Readonly<Offset>, image: Box): Box {
  return {
    ...box,
    x: step(box.x, by.x, image.x, image.x + image.w - box.w),
    y: step(box.y, by.y, image.y, image.y + image.h - box.h),
  };
}

/**
 * `box` with its right side moved `by.x` px or its bottom side `by.y` px, one of
 * them 0. Its top left stays put. A finite `ratio` (width ÷ height) is kept on
 * both axes. It grows no further than the edges of `image` or the size of
 * `stage`, and shrinks no side under {@link MIN_BOX_SIDE}.
 */
export function resizeBox(
  box: Box,
  by: Readonly<Offset>,
  ratio: number,
  image: Box,
  stage: Readonly<Size>,
): Box {
  const mostW = Math.min(image.x + image.w - box.x, stage.w);
  const mostH = Math.min(image.y + image.h - box.y, stage.h);
  if (!isPositiveFinite(ratio)) {
    return {
      ...box,
      w: step(box.w, by.x, MIN_BOX_SIDE, mostW),
      h: step(box.h, by.y, MIN_BOX_SIDE, mostH),
    };
  }
  const w = step(
    Math.min(box.w, box.h * ratio),
    by.x + by.y * ratio,
    MIN_BOX_SIDE * Math.max(1, ratio),
    Math.min(mostW, mostH * ratio),
  );
  return { ...box, w, h: w / ratio };
}

function placeUnder(at: number, size: number, start: number, length: number, stage: number) {
  const slack = stage - size;
  const onStage = slack > 0 ? slack / 2 : clamp(at, slack, 0);
  return clamp(onStage, start + length - size, start);
}

/**
 * The image's rectangle one zoom step nearer (`into`) or further away, about the
 * middle of `box`, which stays where it is. It zooms from the whole image, centred
 * on the stage, to five times that, never leaves the box off the image, and leaves
 * no gap beside an image larger than the stage.
 */
export function zoomImage(image: Box, into: boolean, box: Box, stage: Readonly<Size>): Box {
  const ratio = image.w / image.h;
  const whole = fitAspectBox({ x: 0, y: 0, ...stage }, ratio);
  const next = into ? image.w * ZOOM_STEP : image.w / ZOOM_STEP;
  const least = Math.max(whole.w, box.w, box.h * ratio);
  const w = step(image.w, next - image.w, least, whole.w * MAX_ZOOM);
  const h = w / ratio;
  const about = (from: number, middle: number) => middle + ((from - middle) * w) / image.w;
  return {
    x: placeUnder(about(image.x, box.x + box.w / 2), w, box.x, box.w, stage.w),
    y: placeUnder(about(image.y, box.y + box.h / 2), h, box.y, box.h, stage.h),
    w,
    h,
  };
}

/** How far to move the picture so that `box` stands on the stage, or as much of it as fits. */
export function shiftIntoView(box: Box, stage: Readonly<Size>): Offset {
  return {
    x: Math.max(0 - box.x, Math.min(0, stage.w - box.x - box.w)),
    y: Math.max(0 - box.y, Math.min(0, stage.h - box.y - box.h)),
  };
}

function inUnit(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n >= 0 && n <= 1;
}

function isPositiveFinite(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0;
}

export function isRenderableCrop(crop: ImageCrop | null | undefined): crop is ImageCrop {
  if (!crop) return false;
  const { x, y, w, h } = crop;
  if (![x, y, w, h].every((n) => inUnit(n))) return false;
  if (w <= 0 || h <= 0) return false;
  if (x + w > 1.0001 || y + h > 1.0001) return false;
  if (w >= 0.9999 && h >= 0.9999) return false;
  return true;
}

const MIN_CROP_ASPECT = 0.05;
const MAX_CROP_ASPECT = 20;

/**
 * The crop's true pixel aspect (width ÷ height) when its source dims were
 * captured, else `fallback`. Mirrors `cropAspectRatio` in cire/invites.
 */
export function cropAspectRatio(crop: ImageCrop | null | undefined, fallback: number): number {
  if (!crop) return fallback;
  const { w, h, natW, natH } = crop;
  if (!isPositiveFinite(natW) || !isPositiveFinite(natH)) return fallback;
  if (!isPositiveFinite(w) || !isPositiveFinite(h)) return fallback;
  const aspect = (w * natW) / (h * natH);
  if (!Number.isFinite(aspect) || aspect < MIN_CROP_ASPECT || aspect > MAX_CROP_ASPECT) {
    return fallback;
  }
  return aspect;
}

function cssUrlValue(imageUrl: string): string {
  let out = "";
  for (const ch of imageUrl) {
    if (ch.charCodeAt(0) < 0x20) continue;
    if (ch === "\\" || ch === '"') out += "\\";
    out += ch;
  }
  return out;
}

/**
 * UNIFORM crop render (single-value `background-size`) — the image keeps its
 * proportions, never stretched. The caller owns the box's `aspect-ratio` (use
 * `cropAspectRatio`) and `overflow: hidden`. Mirrors cire/invites.
 */
export function cropBackgroundStyle(
  imageUrl: string,
  crop: ImageCrop | null | undefined,
): Record<string, string> | null {
  if (!isRenderableCrop(crop)) return null;
  const { x, y, w, h } = crop;
  const size = (100 / w).toFixed(4);
  const posX = w >= 1 ? "0" : ((x / (1 - w)) * 100).toFixed(4);
  const posY = h >= 1 ? "0" : ((y / (1 - h)) * 100).toFixed(4);
  return {
    "background-image": `url("${cssUrlValue(imageUrl)}")`,
    "background-repeat": "no-repeat",
    "background-size": `${size}%`,
    "background-position": `${posX}% ${posY}%`,
  };
}

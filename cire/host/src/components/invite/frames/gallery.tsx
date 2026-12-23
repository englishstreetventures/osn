import type { DEFAULT_FRAME_ID, FrameId } from "@cire/invite-frames";
import type { JSX } from "@solidjs/web";

import type { FramePreview } from "./frame-preview";

/** Every frame's preview but the default's, which the builder already holds. */
export const FRAME_PREVIEWS = {
  gala: () => import("./gala/preview"),
  atelier: () => import("./atelier/preview"),
} satisfies Record<
  Exclude<FrameId, typeof DEFAULT_FRAME_ID>,
  () => Promise<{ default: FramePreview }>
>;

/** The picker's drawing of each frame, 120 by 84. */
export const FRAME_DRAWINGS = {
  classic: ClassicDrawing,
  gala: GalaDrawing,
  atelier: AtelierDrawing,
} satisfies Record<FrameId, () => JSX.Element>;

function ClassicDrawing() {
  return (
    <svg viewBox="0 0 120 84" width="120" height="84" aria-hidden="true" class="text-text-muted">
      <line x1="30" y1="14" x2="90" y2="14" stroke="currentColor" stroke-width="2" />
      <line x1="36" y1="22" x2="84" y2="22" stroke="currentColor" stroke-width="2" />
      <line x1="42" y1="30" x2="78" y2="30" stroke="currentColor" stroke-width="2" />
      <rect
        x="35"
        y="40"
        width="50"
        height="34"
        fill="currentColor"
        fill-opacity="0.15"
        stroke="currentColor"
        stroke-width="2"
      />
    </svg>
  );
}

function GalaDrawing() {
  return (
    <svg viewBox="0 0 120 84" width="120" height="84" aria-hidden="true" class="text-text-muted">
      <line x1="10" y1="14" x2="70" y2="14" stroke="currentColor" stroke-width="2" />
      <line x1="10" y1="22" x2="60" y2="22" stroke="currentColor" stroke-width="2" />
      <line x1="10" y1="30" x2="50" y2="30" stroke="currentColor" stroke-width="2" />
      <rect
        x="55"
        y="38"
        width="55"
        height="36"
        fill="currentColor"
        fill-opacity="0.15"
        stroke="currentColor"
        stroke-width="2"
      />
    </svg>
  );
}

function AtelierDrawing() {
  return (
    <svg viewBox="0 0 120 84" width="120" height="84" aria-hidden="true" class="text-text-muted">
      <rect
        x="8"
        y="6"
        width="104"
        height="72"
        rx="4"
        fill="none"
        stroke="currentColor"
        stroke-width="1.25"
        stroke-opacity="0.55"
      />
      <path
        d="M36 44 V28 A24 20 0 0 1 84 28 V44 Z"
        fill="currentColor"
        fill-opacity="0.1"
        stroke="currentColor"
        stroke-width="1.75"
      />
      <line x1="46" y1="27" x2="74" y2="27" stroke="currentColor" stroke-width="2" />
      <line x1="50" y1="34" x2="70" y2="34" stroke="currentColor" stroke-width="1.5" />
      <rect
        x="30"
        y="50"
        width="60"
        height="20"
        rx="2"
        fill="currentColor"
        fill-opacity="0.12"
        stroke="currentColor"
        stroke-width="1.75"
      />
    </svg>
  );
}

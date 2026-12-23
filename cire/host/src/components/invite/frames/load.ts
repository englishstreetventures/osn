import { DEFAULT_FRAME_ID } from "@cire/invite-frames";
import type { JSX } from "@solidjs/web";

import classic from "./classic/preview";
import type { FramePreview } from "./frame-preview";

/** A frame as the previews draw it, with the id its name comes from. */
export interface ShownFrame {
  readonly id: string;
  readonly preview: FramePreview;
  /** The frame this one stands in for, when that one's file did not load. */
  readonly insteadOf?: string;
}

type Gallery = typeof import("./gallery");

/** What the previews draw when the wedding's own frame has no preview to draw. */
export const DEFAULT_FRAME: ShownFrame = { id: DEFAULT_FRAME_ID, preview: classic };

const ready = new Map<string, FramePreview>([[DEFAULT_FRAME_ID, classic]]);
const pending = new Map<string, Promise<FramePreview>>();

let gallery: Promise<Gallery> | undefined;

function loadGallery(): Promise<Gallery> {
  gallery ??= import("./gallery").catch((error: unknown) => {
    gallery = undefined;
    throw error;
  });
  return gallery;
}

function own<T>(record: Readonly<Record<string, T>>, id: string): T | undefined {
  return Object.hasOwn(record, id) ? record[id] : undefined;
}

/** The preview of a frame whose file is already here. */
export function readyPreview(id: string): FramePreview | undefined {
  return ready.get(id);
}

async function fetchPreview(id: string): Promise<FramePreview> {
  const load = own((await loadGallery()).FRAME_PREVIEWS, id);
  const preview = load ? (await load()).default : classic;
  ready.set(id, preview);
  return preview;
}

/** A frame's preview, from its own file. An id with no frame gets the default's. */
export function loadFramePreview(id: string): Promise<FramePreview> {
  let loading = pending.get(id);
  if (!loading) {
    loading = fetchPreview(id).finally(() => pending.delete(id));
    pending.set(id, loading);
  }
  return loading;
}

/** Starts the gallery early. A failure is left to whoever needs it. */
export function preloadGallery(): void {
  void loadGallery().catch(() => undefined);
}

/** Starts a frame's file early. A failure is left to whoever draws it. */
export function preloadFramePreview(id: string): void {
  if (!ready.has(id)) void loadFramePreview(id).catch(() => undefined);
}

/** The picker's drawing of a frame. An id with no drawing gets the default's. */
export async function loadFrameDrawing(id: string): Promise<() => JSX.Element> {
  const { FRAME_DRAWINGS } = await loadGallery();
  return own<() => JSX.Element>(FRAME_DRAWINGS, id) ?? FRAME_DRAWINGS[DEFAULT_FRAME_ID];
}

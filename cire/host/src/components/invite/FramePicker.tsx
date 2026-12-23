import { FRAMES } from "@cire/invite-frames";
import type { JSX } from "@solidjs/web";
import { createEffect, createSignal, For, Show } from "solid-js";

import { LinkPill } from "../LinkPill";
import { loadFrameDrawing } from "./frames/load";
import { isFrameLocked } from "./model";
import { pickerCardClass } from "./picker-card";

export default function FramePicker(props: {
  entitlements: string[];
  /** The server-acknowledged current frame id. */
  currentId: string;
  saving: boolean;
  onSelect: (frameId: string) => void;
  /** The guest invite URL previewing a frame (`?frame=<id>`). */
  previewHref: (frameId: string) => string;
}) {
  const [activeFrameId, setActiveFrameId] = createSignal<string | null>(null);
  const activeFrameIdOrDefault = (): string | undefined => {
    const wanted = activeFrameId() ?? props.currentId;
    return FRAMES.some((f) => f.id === wanted) ? wanted : FRAMES[0]?.id;
  };

  const radioRefs = new Map<string, HTMLButtonElement>();

  const locked = (id: string): boolean => {
    const frame = FRAMES.find((f) => f.id === id);
    return frame ? isFrameLocked(frame.tier, props.entitlements) : false;
  };

  function stepFrame(fromId: string, delta: 1 | -1): string | undefined {
    const ids = FRAMES.map((f): string => f.id);
    if (ids.length === 0) return undefined;
    const from = ids.indexOf(fromId);
    const fromIndex = from === -1 ? 0 : from;
    return ids[(fromIndex + delta + ids.length) % ids.length];
  }

  function focusFrame(id: string) {
    setActiveFrameId(id);
    radioRefs.get(id)?.focus();
    if (!locked(id)) props.onSelect(id);
  }

  function onFrameKeyDown(e: KeyboardEvent, currentId: string) {
    const ids = FRAMES.map((f): string => f.id);
    if (ids.length === 0) return;
    let nextId: string | undefined;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        nextId = stepFrame(currentId, 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        nextId = stepFrame(currentId, -1);
        break;
      case "Home":
        nextId = ids[0];
        break;
      case "End":
        nextId = ids[ids.length - 1];
        break;
      default:
        return;
    }
    if (!nextId) return;
    e.preventDefault();
    focusFrame(nextId);
  }

  return (
    <>
      <div class="flex flex-wrap gap-3" role="radiogroup" aria-label="Invite frame">
        <For each={[...FRAMES]}>
          {(frame) => {
            const isLocked = () => isFrameLocked(frame.tier, props.entitlements);
            const checked = () => props.currentId === frame.id;
            return (
              <div class={pickerCardClass(checked())}>
                <button
                  type="button"
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a card that shows its choice; a native radio cannot hold it
                  role="radio"
                  ref={(el) => radioRefs.set(frame.id, el)}
                  aria-checked={checked() ? "true" : "false"}
                  aria-disabled={isLocked() || props.saving ? "true" : undefined}
                  tabindex={activeFrameIdOrDefault() === frame.id ? 0 : -1}
                  onClick={() => {
                    if (isLocked()) return;
                    setActiveFrameId(frame.id);
                    props.onSelect(frame.id);
                  }}
                  onKeyDown={(e) => onFrameKeyDown(e, frame.id)}
                  class="flex min-w-32 flex-col items-start gap-1 text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                >
                  <FrameThumbnail id={frame.id} currentId={props.currentId} />
                  <span class="font-body text-ui-sm">{frame.name}</span>
                  <Show when={isLocked()}>
                    <span class="text-gold-ink text-ui-xs tracking-ui-wider uppercase">Locked</span>
                  </Show>
                  <Show when={checked()}>
                    <span class="text-gold-ink text-ui-xs tracking-ui-wider uppercase">
                      Current
                    </span>
                  </Show>
                </button>
                <Show when={!isLocked()}>
                  <LinkPill
                    href={props.previewHref(frame.id)}
                    hint={frame.name}
                    label="Preview live"
                  />
                </Show>
              </div>
            );
          }}
        </For>
      </div>
      <p class="font-body text-text-muted text-ui-sm">
        Saved instantly — open your invite link to preview it live.
      </p>
    </>
  );
}

function FrameThumbnail(props: { id: string; currentId: string }) {
  const [drawing, setDrawing] = createSignal<() => JSX.Element>();
  createEffect(
    () => (drawing() ? undefined : [props.id, props.currentId]),
    (missing) => {
      if (!missing) return;
      let left = false;
      void loadFrameDrawing(missing[0]!).then(
        (Drawing) => left || setDrawing(() => Drawing),
        () => undefined,
      );
      return () => {
        left = true;
      };
    },
  );
  return <span class="block h-21 w-30">{drawing()?.()}</span>;
}

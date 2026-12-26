import { FRAMES } from "@cire/invite-frames";
import { createSignal, For, Show } from "solid-js";

import { LinkPill } from "../LinkPill";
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
                  class="flex min-w-32 flex-col items-start gap-1 text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50 max-[20rem]:min-w-[min(100%,8rem)]"
                >
                  <FrameThumbnail id={frame.id} />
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

function ClassicThumbnail() {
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

function GalaThumbnail() {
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

function AtelierThumbnail() {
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

function FrameThumbnail(props: { id: string }) {
  if (props.id === "gala") return <GalaThumbnail />;
  if (props.id === "atelier") return <AtelierThumbnail />;
  return <ClassicThumbnail />;
}

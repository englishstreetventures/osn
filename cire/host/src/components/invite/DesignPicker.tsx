import { DESIGNS } from "@cire/invite-designs";
import { createSignal, For, Show } from "solid-js";

import { LinkPill } from "../LinkPill";
import { isDesignLocked } from "./model";
import { pickerCardClass } from "./picker-card";

export default function DesignPicker(props: {
  entitlements: string[];
  /** The server-acknowledged current design id. */
  currentId: string;
  saving: boolean;
  onSelect: (designId: string) => void;
  /** The guest invite URL previewing a design (`?design=<id>`). */
  previewHref: (designId: string) => string;
}) {
  const [activeDesignId, setActiveDesignId] = createSignal<string | null>(null);
  const activeDesignIdOrDefault = (): string | undefined => {
    const wanted = activeDesignId() ?? props.currentId;
    return DESIGNS.some((d) => d.id === wanted) ? wanted : DESIGNS[0]?.id;
  };

  const radioRefs = new Map<string, HTMLButtonElement>();

  const locked = (id: string): boolean => {
    const design = DESIGNS.find((d) => d.id === id);
    return design ? isDesignLocked(design.tier, props.entitlements) : false;
  };

  function stepDesign(fromId: string, delta: 1 | -1): string | undefined {
    const ids = DESIGNS.map((d): string => d.id);
    if (ids.length === 0) return undefined;
    const from = ids.indexOf(fromId);
    const fromIndex = from === -1 ? 0 : from;
    return ids[(fromIndex + delta + ids.length) % ids.length];
  }

  function focusDesign(id: string) {
    setActiveDesignId(id);
    radioRefs.get(id)?.focus();
    if (!locked(id)) props.onSelect(id);
  }

  function onDesignKeyDown(e: KeyboardEvent, currentId: string) {
    const ids = DESIGNS.map((d): string => d.id);
    if (ids.length === 0) return;
    let nextId: string | undefined;
    switch (e.key) {
      case "ArrowRight":
      case "ArrowDown":
        nextId = stepDesign(currentId, 1);
        break;
      case "ArrowLeft":
      case "ArrowUp":
        nextId = stepDesign(currentId, -1);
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
    focusDesign(nextId);
  }

  return (
    <>
      <div class="flex flex-wrap gap-3" role="radiogroup" aria-label="Invite design">
        <For each={[...DESIGNS]}>
          {(design) => {
            const isLocked = () => isDesignLocked(design.tier, props.entitlements);
            const checked = () => props.currentId === design.id;
            return (
              <div class={pickerCardClass(checked())}>
                <button
                  type="button"
                  // oxlint-disable-next-line jsx-a11y/prefer-tag-over-role -- a card that shows its choice; a native radio cannot hold it
                  role="radio"
                  ref={(el) => radioRefs.set(design.id, el)}
                  aria-checked={checked() ? "true" : "false"}
                  aria-disabled={isLocked() || props.saving ? "true" : undefined}
                  tabindex={activeDesignIdOrDefault() === design.id ? 0 : -1}
                  onClick={() => {
                    if (isLocked()) return;
                    setActiveDesignId(design.id);
                    props.onSelect(design.id);
                  }}
                  onKeyDown={(e) => onDesignKeyDown(e, design.id)}
                  class="flex min-w-32 flex-col items-start gap-1 text-left aria-disabled:cursor-not-allowed aria-disabled:opacity-50"
                >
                  <DesignThumbnail id={design.id} />
                  <span class="font-body text-ui-sm">{design.name}</span>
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
                    href={props.previewHref(design.id)}
                    hint={design.name}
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

function DesignThumbnail(props: { id: string }) {
  return props.id === "gala" ? <GalaThumbnail /> : <ClassicThumbnail />;
}

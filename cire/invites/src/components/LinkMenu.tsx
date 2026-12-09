import { buttonClass } from "@cire/ui/button";
import { MENU_TOUCH } from "@shared/ui/ui/menu-touch-classes";
import { createSignal, createUniqueId, For, onCleanup, Show } from "solid-js";

import { Z_CLASS } from "../lib/z-index";
import { moveFocus, pressedByPointer } from "./quiet-focus";

/** One way out of the menu: a link to another site, or a file to save. */
export interface LinkMenuItem {
  label: string;
  href: string;
  /**
   * A filename: the item saves the file at `href` rather than opening it. Absent,
   * the link opens in a new tab with no opener and no referrer.
   */
  download?: string;
}

interface LinkMenuProps {
  /** The trigger's words, which are its name. */
  label: string;
  /** The menu's accessible name ("Add to calendar options"). */
  menuLabel: string;
  items: readonly LinkMenuItem[];
  /** Runs as the menu opens, before it renders: for an item built on demand. */
  onOpen?: () => void;
  /** Classes added to the trigger, for its place in the row: `mt-1`. */
  class?: string;
}

const TRIGGER_CLASS = `${buttonClass({ variant: "touchLink", size: "md" })} min-h-11`;

const ITEM_CLASS = MENU_TOUCH.row;

const MENU_WIDTH = 224;

const ITEM_HEIGHT = 44;
const ITEM_GAP = 4;
const MENU_CHROME = 2 * 8 + 2;

function estimatedMenuHeight(count: number): number {
  return count * ITEM_HEIGHT + Math.max(0, count - 1) * ITEM_GAP + MENU_CHROME;
}

const MARGIN = 8;

interface PopoverPosition {
  top: number;
  left: number;
  origin: string;
}

/**
 * A text action that opens a menu of links — "Add to calendar" and its two
 * calendars, "Open in maps" and its map apps.
 *
 * ## Opening
 *
 * By keyboard, the ARIA menu-button pattern: Enter or Space on the trigger
 * opens the menu on its first item, ArrowDown too, and ArrowUp on its last.
 *
 * By a tap or a click, on the menu itself rather than an item, and quietly
 * (`quiet-focus.ts`): the guest has chosen nothing yet, and an item filled gold
 * the moment the menu opens reads as already chosen. The arrows reach the
 * items from there. A click is a pointer's when it carries a `pointerType`
 * (Chromium) or counts presses in `detail` (Firefox, Safari); a screen
 * reader's synthesised click may read either way, and one read as a pointer's
 * lands on the menu, whose items the arrows reach.
 *
 * ## Keys in the menu
 *
 * ArrowDown and ArrowUp move between the items and wrap round, Home and End go
 * to either end, and Escape closes it with focus back on the trigger. Choosing
 * an item closes it onto the trigger too: the item goes with the menu, and
 * focus left on it would fall to the document's `<body>`, outside the modal
 * sheet. Tab closes it as well, from the trigger, so the browser carries on to
 * whatever comes next. The items are out of the Tab order (`tabindex="-1"`);
 * the arrows reach them.
 *
 * Every key the menu takes cancels its default action. The menu's DOM sits
 * inside the sheet's focusable scrollport, where an arrow, Home or End would
 * otherwise scroll the sheet under a menu fixed to the viewport.
 *
 * ## Where it paints
 *
 * In the top layer, as a `popover`, rendered in place: the sheet is a modal
 * dialog, which paints above every stacking context and makes everything
 * outside it inert, so a menu portalled elsewhere or ranked by `z-index` would
 * be hidden behind the sheet or dead in front of it.
 */
export function LinkMenu(props: LinkMenuProps) {
  const [open, setOpen] = createSignal(false);
  const [position, setPosition] = createSignal<PopoverPosition>({
    top: 0,
    left: 0,
    origin: "0 0",
  });
  const popoverId = createUniqueId();

  let buttonRef: HTMLButtonElement | undefined;
  let popoverRef: HTMLDivElement | undefined;

  function items(): HTMLElement[] {
    return popoverRef ? [...popoverRef.querySelectorAll<HTMLElement>('[role="menuitem"]')] : [];
  }

  function dismiss() {
    setOpen(false);
    detachListeners();
  }

  function close() {
    dismiss();
    buttonRef?.focus();
  }

  function updatePosition() {
    if (!buttonRef) return;
    const rect = buttonRef.getBoundingClientRect();
    const width = popoverRef?.offsetWidth || MENU_WIDTH;
    const height = popoverRef?.offsetHeight || estimatedMenuHeight(props.items.length);
    const maxLeft = Math.max(MARGIN, window.innerWidth - width - MARGIN);
    const left = Math.min(rect.left, maxLeft);
    const below = rect.bottom + MARGIN;
    const above = rect.top - MARGIN - height;
    const fitsBelow = below + height <= window.innerHeight - MARGIN;
    const over = !fitsBelow && above >= MARGIN;
    setPosition({
      top: over ? above : below,
      left,
      origin: `${rect.left - left}px ${over ? "100%" : "0"}`,
    });
  }

  function onKeyDown(e: KeyboardEvent) {
    if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
  }

  function onMenuKeyDown(e: KeyboardEvent) {
    const list = items();
    if (list.length === 0) return;
    const at = list.indexOf(document.activeElement as HTMLElement);
    let next: number;
    switch (e.key) {
      case "ArrowDown":
        next = at < 0 ? 0 : (at + 1) % list.length;
        break;
      case "ArrowUp":
        next = at < 0 ? list.length - 1 : (at - 1 + list.length) % list.length;
        break;
      case "Home":
        next = 0;
        break;
      case "End":
        next = list.length - 1;
        break;
      case "Tab":
        close();
        return;
      default:
        return;
    }
    e.preventDefault();
    list[next]?.focus();
  }

  function onDocumentPointer(e: MouseEvent) {
    const target = e.target as Node | null;
    if (!target) return;
    if (popoverRef?.contains(target)) return;
    if (buttonRef?.contains(target)) return;
    dismiss();
  }

  let rafPending = false;
  function onScrollOrResize() {
    if (rafPending) return;
    rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      updatePosition();
    });
  }

  let listenersAttached = false;
  function attachListeners() {
    if (listenersAttached) return;
    listenersAttached = true;
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onDocumentPointer);
    window.addEventListener("scroll", onScrollOrResize, { capture: true, passive: true });
    window.addEventListener("resize", onScrollOrResize);
  }
  function detachListeners() {
    if (!listenersAttached) return;
    listenersAttached = false;
    document.removeEventListener("keydown", onKeyDown);
    document.removeEventListener("mousedown", onDocumentPointer);
    window.removeEventListener("scroll", onScrollOrResize, { capture: true });
    window.removeEventListener("resize", onScrollOrResize);
  }

  onCleanup(detachListeners);

  function show(focus: "first" | "last" | "menu") {
    props.onOpen?.();
    updatePosition();
    attachListeners();
    setOpen(true);
    queueMicrotask(() => {
      if (focus === "menu") {
        moveFocus(popoverRef, true);
        return;
      }
      const list = items();
      (focus === "first" ? list[0] : list.at(-1))?.focus();
    });
  }

  function toggle(e: MouseEvent) {
    if (open()) {
      dismiss();
      return;
    }
    show(pressedByPointer(e) ? "menu" : "first");
  }

  function onTriggerKeyDown(e: KeyboardEvent) {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    show(e.key === "ArrowDown" ? "first" : "last");
  }

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        class={props.class ? `${TRIGGER_CLASS} ${props.class}` : TRIGGER_CLASS}
        aria-haspopup="menu"
        aria-expanded={open() ? "true" : "false"}
        aria-controls={popoverId}
        onClick={toggle}
        onKeyDown={onTriggerKeyDown}
      >
        {props.label}
      </button>
      <Show when={open()}>
        <div
          ref={(el) => {
            popoverRef = el;
            if (typeof el.showPopover !== "function") return;
            el.setAttribute("popover", "manual");
            queueMicrotask(() => {
              if (!el.isConnected) return;
              el.showPopover();
              updatePosition();
            });
          }}
          id={popoverId}
          role="menu"
          aria-label={props.menuLabel}
          tabindex="-1"
          onKeyDown={onMenuKeyDown}
          class={`${MENU_TOUCH.panel} menu-pop fade-in-0 zoom-in fixed ${Z_CLASS.MODAL_POPOVER} inset-auto m-0 max-w-[calc(100vw-1rem)]`}
          style={{
            top: `${position().top}px`,
            left: `${position().left}px`,
            "transform-origin": position().origin,
          }}
        >
          <For each={props.items} keyed={false}>
            {(item) => (
              <a
                role="menuitem"
                tabindex="-1"
                href={item().href}
                download={item().download}
                target={item().download === undefined ? "_blank" : undefined}
                rel={item().download === undefined ? "noopener noreferrer" : undefined}
                class={ITEM_CLASS}
                onClick={close}
              >
                {item().label}
              </a>
            )}
          </For>
        </div>
      </Show>
    </>
  );
}

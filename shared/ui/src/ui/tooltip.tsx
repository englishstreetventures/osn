import type { JSX } from "@solidjs/web";
import { Popover as SdkPopover, PopoverContent as SdkPopoverContent } from "@ui-sdk/solid/popover";
import { createSignal, createUniqueId, omit, onCleanup, Show } from "solid-js";

import { portalMount } from "./portal-mount";

const OPEN_DELAY = 400;

const SKIP_DELAY = 300;

const TRIGGER =
  "base:inline-block base:[cursor:inherit] base:[text-align:inherit] base:[text-indent:inherit] base:[text-shadow:inherit] base:[text-transform:inherit] base:[word-spacing:inherit] base:[-webkit-tap-highlight-color:transparent] base:outline-none " +
  "base:focus-visible:*:outline-2 base:focus-visible:*:outline-solid base:focus-visible:*:-outline-offset-2 base:focus-visible:*:outline-ui-focus " +
  "base:focus-visible:not-has-[>:not([hidden])]:outline-2 base:focus-visible:not-has-[>:not([hidden])]:outline-solid base:focus-visible:not-has-[>:not([hidden])]:-outline-offset-2 base:focus-visible:not-has-[>:not([hidden])]:outline-ui-focus";

const LAYER = 'dialog, [role="dialog"], [role="alertdialog"], [data-slot="popover-content"]';

const PANEL =
  "base:bg-ui-surface-raised base:text-ui-ink base:border-ui-hairline base:pointer-events-auto base:z-50 base:max-w-ui-xs base:rounded-ui-md base:border base:px-2 base:py-1 base:text-ui-xs base:leading-ui-snug base:shadow-md " +
  "base:data-[open]:not-data-[instant]:animate-in base:data-[open]:fade-in-0 base:data-[open]:zoom-in base:data-[side=top]:origin-bottom base:data-[side=bottom]:origin-top";

type Via = "pointer" | "keyboard";

let shown: (() => void) | undefined;

let closedAt = Number.NEGATIVE_INFINITY;

interface TooltipProps {
  /**
   * The explanation. A screen reader gets it as the trigger's description; a
   * sighted reader sees it in a panel on hover or keyboard focus. One string
   * feeds both, so neither copy can drift from the other.
   */
  text: string;
  /** What the explanation is about: a badge, a glyph, a chip. One element, never a control and never inside one. */
  children: JSX.Element;
}

type Point = { x: number; y: number };

const REST = 100;

function inTriangle(p: Point, a: Point, b: Point, c: Point) {
  const side = (p1: Point, p2: Point, p3: Point) =>
    (p1.x - p3.x) * (p2.y - p3.y) - (p2.x - p3.x) * (p1.y - p3.y);
  const d1 = side(p, a, b);
  const d2 = side(p, b, c);
  const d3 = side(p, c, a);
  return !((d1 < 0 || d2 < 0 || d3 < 0) && (d1 > 0 || d2 > 0 || d3 > 0));
}

/**
 * A short label that explains itself on hover and on keyboard focus.
 *
 * The trigger is a `<button type="button">` around the children, so it is a
 * tab stop named by the children's own words, and it points `aria-describedby`
 * at a hidden copy of `text` inside it. A screen reader therefore hears the
 * explanation once, as the description, whether the panel is open or not, and
 * as written even inside an `uppercase` run. The panel is for the eye only:
 * `role="tooltip"`, `aria-hidden`, and never focused. Pressing the trigger
 * does nothing but close the panel. Use it where the explanation is a
 * convenience; an explanation a reader needs belongs in visible text.
 *
 * Keyboard focus draws the house focus ring on the trigger's child, 2px of
 * `--ui-focus` inside its own edge, so it follows the child's radius and a
 * line that clips its overflow cannot cut it off; a child of bare text gets
 * the ring on the trigger instead. A mouse press draws none.
 *
 * The panel is UI SDK's popover, mounted only while it is open, placed above
 * the trigger (below where there is no room). It renders into the last open
 * modal `<dialog>` (`portalMount`), else `<body>`; no caller needs another
 * place, so it takes no `container`. Escape on a panel the keyboard opened
 * closes it and nothing else, and the focus stays on the trigger; a second
 * Escape reaches whatever it sits in. Escape on a panel the pointer opened
 * closes it and goes on to wherever the focus is, such as a search field it
 * clears, unless the trigger sits in a dialog or a popover, which the same
 * press would otherwise close as well.
 *
 * ## Timing and motion
 *
 * A pointer opens it {@link OPEN_DELAY}ms after it arrives; a press closes
 * it, so a touch, which presses as it arrives, never opens one. That panel
 * grows from the trigger with a fade and the shared entry scale. It stays
 * while the pointer heads from the trigger onto it, inside the triangle from
 * the last point on the trigger to the panel's near edge, and while it rests
 * on either; it goes the moment the pointer leaves that path, or
 * {@link REST}ms after it stops on the way, with no exit. While another panel
 * is open, or within {@link SKIP_DELAY}ms of one closing, the next opens at
 * once and does not animate, so a row of badges read one after another shows
 * each explanation in place. One panel is open at a time.
 *
 * Keyboard focus opens it at once and still, as every tooltip the keyboard
 * opens here does, and blur closes it. A focus that comes with a pointer press
 * opens nothing. Reduced motion needs nothing here: `tokens.css` switches
 * `animate-in` off for the whole page.
 */
export function Tooltip(props: TooltipProps) {
  const id = createUniqueId();
  const [open, setOpen] = createSignal<Via | null>(null);
  const [instant, setInstant] = createSignal(false);
  let via: Via | null = null;
  let trigger!: HTMLButtonElement;
  let panel: HTMLElement | undefined;
  let timer: number | undefined;

  const cancel = () => {
    window.clearTimeout(timer);
    timer = undefined;
  };

  let atX = Number.NaN;
  let atY = Number.NaN;
  let apex: Point | undefined;
  let toward: HTMLElement | undefined;
  let rest: number | undefined;

  const crossing = (point: Point) => {
    window.clearTimeout(rest);
    if (!apex || !toward) return false;
    const box = toward.getBoundingClientRect();
    const near = box.top >= apex.y ? box.top : box.bottom;
    if (!inTriangle(point, apex, { x: box.left, y: near }, { x: box.right, y: near })) return false;
    rest = window.setTimeout(close, REST);
    return true;
  };

  const onMove = (event: PointerEvent) => {
    const target = event.target as Node | null;
    if (trigger.contains(target) || panel?.contains(target)) {
      apex = undefined;
      window.clearTimeout(rest);
      return;
    }
    if (!crossing({ x: event.clientX, y: event.clientY })) close();
  };

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Escape" || event.defaultPrevented) return;
    close();
    if (trigger.closest(LAYER)) event.preventDefault();
  };

  const listen = (on: boolean) => {
    if (on) {
      document.addEventListener("pointermove", onMove, true);
      document.addEventListener("keydown", onKey, true);
    } else {
      document.removeEventListener("pointermove", onMove, true);
      document.removeEventListener("keydown", onKey, true);
    }
  };

  function close() {
    cancel();
    listen(false);
    apex = undefined;
    window.clearTimeout(rest);
    panel = undefined;
    toward = undefined;
    if (via === null) return;
    via = null;
    closedAt = performance.now();
    if (shown === close) shown = undefined;
    setOpen(null);
  }

  function show(how: Via, now: boolean) {
    cancel();
    const reveal = (still: boolean) => {
      if (shown !== close) shown?.();
      shown = close;
      via = how;
      listen(how === "pointer");
      setInstant(still);
      setOpen(how);
    };
    if (now || shown !== undefined || performance.now() - closedAt < SKIP_DELAY) reveal(true);
    else {
      timer = window.setTimeout(() => {
        timer = undefined;
        reveal(false);
      }, OPEN_DELAY);
    }
  }

  onCleanup(() => {
    cancel();
    listen(false);
    window.clearTimeout(rest);
    if (shown === close) shown = undefined;
    via = null;
  });

  const track = (event: PointerEvent) => {
    atX = event.clientX;
    atY = event.clientY;
  };

  const leave =
    (from: () => HTMLElement | undefined, to: () => HTMLElement | undefined) =>
    (event: PointerEvent) => {
      if (via === null) cancel();
      if (via !== "pointer") return;
      const next = event.relatedTarget as Node | null;
      if (from()?.contains(next) || to()?.contains(next)) return;
      const point = { x: event.clientX, y: event.clientY };
      apex = Number.isNaN(atX) ? point : { x: atX, y: atY };
      toward = to();
      if (!crossing(point)) close();
    };

  return (
    <>
      <button
        ref={trigger}
        type="button"
        aria-describedby={id}
        class={TRIGGER}
        onPointerEnter={(event) => {
          track(event);
          if (via === null && timer === undefined) show("pointer", false);
        }}
        onPointerMove={track}
        onPointerLeave={leave(
          () => trigger,
          () => panel,
        )}
        onPointerDown={() => close()}
        onClick={() => close()}
        onFocus={() => {
          if (trigger.matches(":focus-visible")) show("keyboard", true);
        }}
        onBlur={() => {
          if (via === "keyboard") close();
        }}
      >
        {props.children}
        <span id={id} hidden>
          {props.text}
        </span>
      </button>
      <Show when={open()}>
        <SdkPopover
          open
          onOpenChange={(next, details) => {
            if (!next && details.reason !== "focus-out") close();
          }}
        >
          <SdkPopoverContent
            ref={(el: HTMLElement) => {
              panel = el;
            }}
            anchor={trigger}
            side="top"
            sideOffset={4}
            initialFocus="none"
            finalFocus="none"
            container={portalMount() ?? document.body}
            aria-hidden="true"
            data-instant={instant() ? "" : undefined}
            data-kb-top-layer=""
            class={PANEL}
            onPointerMove={track}
            onPointerLeave={leave(
              () => panel,
              () => trigger,
            )}
            render={(attrs) => (
              <div {...omit(attrs, "aria-labelledby", "tabindex")} role="tooltip" />
            )}
          >
            {props.text}
          </SdkPopoverContent>
        </SdkPopover>
      </Show>
    </>
  );
}

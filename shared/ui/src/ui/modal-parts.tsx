import type { ComponentProps } from "@solidjs/web";
import { clsx } from "clsx";
import { omit, onSettled, type Component } from "solid-js";

import { useModalClose } from "./modal";
import type { SafeProps } from "./props";

const SCROLL_PADDING =
  "calc(var(--ui-dialog-header-height, 0px) + var(--ui-scroll-edge-size, 1rem) + 1.5rem)";

/**
 * Keeps a header stuck to the top of the dialog panel it sits in, and tells
 * the panel how tall it is.
 *
 * Finds the panel by `dialog, [role="dialog"]`, so it serves `Modal`'s
 * `<dialog>` and `Dialog`'s panel alike. While the header is at most a third of
 * the panel's height it writes that height on the panel as
 * `--ui-dialog-header-height`, which the panel's `scroll-padding-top` reads;
 * taller, it stops sticking and writes 0, so the body and the footer can still
 * be scrolled to. Returns the cleanup, or nothing where there is no panel or no
 * `ResizeObserver`.
 */
export function stickyHeader(row: HTMLElement): (() => void) | undefined {
  const panel = row.closest<HTMLElement>('dialog, [role="dialog"]');
  if (!panel || typeof ResizeObserver === "undefined") return undefined;
  const observer = new ResizeObserver(() => {
    const height = row.offsetHeight;
    const tall = height > panel.clientHeight / 3;
    row.style.position = tall ? "static" : "";
    panel.style.setProperty("--ui-dialog-header-height", `${tall ? 0 : height}px`);
  });
  observer.observe(row);
  observer.observe(panel);
  return () => {
    observer.disconnect();
    panel.style.removeProperty("--ui-dialog-header-height");
  };
}

/**
 * The classes that draw the scroll edge under a header stuck to the top of a
 * panel: the `scroll-edge-fade` band on its `::after`, in place of its
 * hairline, where the browser can read a scroll timeline. `ModalHeader` and
 * `DialogHeader` both carry it.
 */
export const SCROLL_EDGE =
  "supports-[animation-timeline:scroll()]:base:border-b-transparent " +
  "supports-[animation-timeline:scroll()]:base:after:scroll-edge-fade";

/**
 * A title row's frame, the part `ModalHeader` and `DialogHeader` share: stuck
 * to the top of the box that scrolls, ends spread apart, a hairline below. Each
 * adds its own fill.
 */
export const HEADER_ROW =
  "base:sticky base:top-0 base:z-1 " +
  "base:flex base:items-center base:justify-between base:border-b base:border-ui-hairline base:p-4";

/** A title's type, which `ModalTitle` and `DialogTitle` share. */
export const TITLE_TYPE = "base:text-ui-ink base:text-ui-md base:font-ui-title";

/** An action row's look, which `ModalFooter` and `DialogFooter` share. */
export const FOOTER_ROW =
  "base:flex base:items-center base:justify-end base:gap-2 base:border-t base:border-ui-hairline base:p-4";

/**
 * A `Modal`'s title row: it stays at the top of the box that scrolls while the
 * body scrolls under it, with a 16px fade below it once the body has passed
 * under, as `DialogHeader` does in a `Dialog`.
 *
 * Put it first in a `frame` `Modal`, which has no padding: as the frame's own
 * child, above a sibling that scrolls (nothing fades, since the frame does not
 * scroll), or as the first child of a scrolling box inside the frame (the
 * content scrolls under it and the fade comes in). It paints the panel's own
 * fill by inheriting it, so it follows the `surface` the panel takes, a
 * caller's `bg-*` and a theme change; a scrolling box between it and the panel
 * that has no fill of its own inherits the panel's too. It names its parent's
 * scroll for its fade and keeps focus clear of itself as that box scrolls, both
 * as inline styles on the parent while it is mounted. Where a browser cannot
 * read a scroll timeline it keeps a hairline under itself instead.
 */
export const ModalHeader: Component<SafeProps<"div">> = (props) => {
  const others = omit(props, "class", "ref");
  let header: HTMLDivElement | undefined;
  onSettled(() => {
    const row = header;
    const scrollport = row?.parentElement;
    const panel = row?.closest<HTMLElement>('dialog, [role="dialog"]');
    if (!row || !scrollport || !panel) return;
    const fills =
      scrollport !== panel && getComputedStyle(scrollport).backgroundColor === "rgba(0, 0, 0, 0)";
    scrollport.style.setProperty("scroll-timeline", "--ui-scroll-edge block");
    scrollport.style.setProperty("scroll-padding-top", SCROLL_PADDING);
    if (fills) scrollport.style.setProperty("background-color", "inherit");
    const release = stickyHeader(row);
    return () => {
      release?.();
      scrollport.style.removeProperty("scroll-timeline");
      scrollport.style.removeProperty("scroll-padding-top");
      if (fills) scrollport.style.removeProperty("background-color");
    };
  });
  return (
    <div
      ref={(el) => {
        header = el;
        if (typeof props.ref === "function") props.ref(el);
      }}
      data-modal-header=""
      class={clsx(HEADER_ROW, "base:shrink-0 base:bg-inherit", SCROLL_EDGE, props.class)}
      {...others}
    />
  );
};

/**
 * A `Modal`'s heading, in `DialogTitle`'s type: the contract's title weight
 * (`--ui-weight-title`, 600 unmapped) at `text-ui-md`. Give it an `id` and pass
 * that to `Modal`'s `labelledBy`, so the dialog is named by what it shows.
 */
export const ModalTitle: Component<SafeProps<"h2">> = (props) => {
  const others = omit(props, "class", "children");
  return (
    <h2 class={clsx(TITLE_TYPE, props.class)} {...others}>
      {props.children}
    </h2>
  );
};

/**
 * A close glyph's look: secondary ink that darkens on hover, fading only its
 * colour. `ModalClose` and `DialogClose`'s `glyph` treatment both draw it.
 */
export const CLOSE_GLYPH =
  "base:text-ui-ink-secondary base:hover:text-ui-ink base:text-ui-lg base:leading-none " +
  "base:cursor-pointer base:[transition-property:color] " +
  "base:[transition-duration:var(--ui-dur-fast)] base:[transition-timing-function:var(--ui-ease-out)]";

/**
 * The close button for a `ModalHeader`, in `DialogClose`'s `glyph` look. A
 * press asks the `Modal` it sits in to close, as Escape does: the `Modal` calls
 * its `onClose` once and plays the exit. An `onClick` runs first, and stops
 * the request by calling `preventDefault()`. Give it an `aria-label` when it
 * shows only a glyph.
 */
export const ModalClose: Component<
  Omit<SafeProps<"button">, "onClick"> & {
    onClick?: (event: MouseEvent & { currentTarget: HTMLButtonElement }) => void;
  }
> = (props) => {
  const others = omit(props, "class", "type", "onClick");
  const close = useModalClose();
  return (
    <button
      type="button"
      class={clsx(CLOSE_GLYPH, props.class)}
      onClick={(event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented) close?.();
      }}
      {...others}
    />
  );
};

/** A `Modal`'s action row, in `DialogFooter`'s look: ends aligned, a hairline above. */
export const ModalFooter: Component<ComponentProps<"div">> = (props) => {
  const others = omit(props, "class");
  return <div class={clsx(FOOTER_ROW, props.class)} {...others} />;
};

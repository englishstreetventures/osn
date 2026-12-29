import Button from "@cire/ui/button";
import { Modal } from "@shared/ui/ui/modal";
import type { JSX } from "@solidjs/web";
import { createSignal, onSettled, Show } from "solid-js";

import { filterThemeVars } from "./invite-theme";
import { trackHeight } from "./track-height";

interface AnimatedModalProps {
  onClose: () => void;
  /**
   * `id` of the element that names this dialog (its title). Wired to
   * `aria-labelledby` so the dialog announces with its heading. Consumers
   * should point this at their existing title element.
   */
  labelledBy?: string;
  /** Fallback accessible name when there is no on-screen title to reference. */
  label?: string;
  /**
   * Validated theme CSS-variable map (usually a `sectionVars(...)` from
   * `invite-theme.ts`), applied to the panel so the modal follows its owning
   * section's theme. The modal paints outside any themed section wrapper, so
   * the variables must be re-declared here to reach its contents. Empty/absent
   * ⇒ the built-in tokens, unchanged. Keys are filtered through the
   * theme-variable allow-list (`filterThemeVars`) before touching the DOM, so
   * this prop can never become an arbitrary inline-style sink.
   */
  themeVars?: Record<string, string>;
  /**
   * Drop the panel's own bottom padding so a child can own the sheet's bottom
   * edge — used by a full-bleed sticky action bar, which supplies its own
   * safe-area padding. Without this the bar would either float above the
   * panel's padding or have to cancel it with a negative margin, which
   * `position: sticky` resolves against the scrollport and so hoists the bar
   * up over the content instead of extending it down (see RsvpPanel).
   */
  flushBottom?: boolean;
  /**
   * Receives the scrollport — the element that scrolls the sheet's content.
   * For a caller that changes what the sheet shows and must put the reader
   * back at the top of it (EventSheet, switching panels).
   */
  scrollRef?: (el: HTMLDivElement) => void;
  /**
   * A control drawn in the toolbar's bar, between the title and the close
   * button, so it stays put while the content scrolls under it — EventSheet's
   * badge to its other panel. Absent ⇒ the title and the close button alone.
   * Only drawn with {@link toolbar}.
   */
  action?: JSX.Element;
  /**
   * The sheet's title, at the start of the toolbar's bar, in the room the
   * action and the close button leave it. It may wrap onto several lines, and
   * the bar grows to hold it. The caller owns the heading element, its `id`
   * (for {@link labelledBy}), its wrapping and its focus. Only drawn with
   * {@link toolbar}.
   */
  title?: JSX.Element;
  /**
   * Draw a bar at the top of the sheet — {@link title}, {@link action}, then
   * the close button — that stays put, frosted, while the content scrolls
   * under it. Set for the sheet's whole life rather than only while the
   * action shows: an action withdrawn mid-visit (EventSheet's past a deadline)
   * must not move the content. Without it, the close button alone sits in the
   * corner, outside the scrollport.
   */
  toolbar?: boolean;
  children: JSX.Element;
}

function CloseButton(props: { onClick: () => void }) {
  return (
    <Button variant="round" size="lg" aria-label="Close" onClick={() => props.onClick()}>
      <span aria-hidden="true">&times;</span>
    </Button>
  );
}

/**
 * The guest site's bottom-sheet modal: the invite's own theming and chrome
 * around `@shared/ui`'s {@link Modal}.
 *
 * ## What the platform owns
 *
 * Everything an overlay usually hand-rolls. `showModal()` supplies the top
 * layer, the focus trap, Escape, the backdrop and the focus restore, and
 * `Modal` supplies the entry and exit choreography as CSS — so there is no
 * animation chunk to import and nothing here to prefetch.
 *
 * ## What is this component's
 *
 * Six things the platform does not do, each the reason a line below exists.
 *
 * The **one height**. The sheet's height is set by the viewport alone — 70% of
 * a phone's, and from `md` 85% of the window up to 640px — whatever it holds,
 * and its content scrolls inside. EventSheet swaps two panels of different
 * heights in it, and a form that grows as the guest answers; a sheet sized to
 * its content would move its edge on every switch and every answer. The
 * scrollport fills the sheet, so a child can end on the sheet's bottom edge
 * however short it is.
 *
 * The **theme variables**, which have to be re-declared on the panel because it
 * paints outside the themed section wrapper it belongs to, and are filtered
 * through the allow-list so the prop cannot become a style sink.
 *
 * The **page scroll lock**. A modal dialog makes the page behind it inert — it
 * cannot be clicked or tabbed into — but inert is not unscrollable, and a sheet
 * that slides while the invite scrolls behind it reads as broken. The lock is
 * on the root element, not `<body>`: the invite gives `<html>` an
 * `overflow-x: clip` (`global.css`), and a root whose overflow is not
 * `visible` keeps the body's value from reaching the viewport, so a body lock
 * styles the body box and leaves the page free to scroll under a wheel or a
 * touch on the sheet's chrome or backdrop. Locking takes a classic scrollbar
 * away, so a page showing one — a window wider than its root — gets
 * `scrollbar-gutter: stable` for as long as the lock holds, and keeps its
 * width; a page showing none gets no gutter. On a short invite with classic
 * scrollbars a gutter would only narrow it, and an overlay scrollbar (a
 * phone's) has no gutter to reserve. An invite with a hero is never short, so
 * its document sets the gutter from the start (`Document.astro`), and this
 * leaves that value in place. The root also takes
 * `overscroll-behavior: none`, so a drag that reaches the end of the sheet's
 * own scroll neither chains into the page nor rubber-bands it, where an
 * engine would do either. All three are put back as the sheet closes.
 *
 * The **frame/scrollport split**. {@link Modal}'s `frame` makes the panel a
 * box that never scrolls, so the scrollport inside it is the only thing that
 * does. Without a toolbar the close button is the scroller's sibling, so it
 * cannot leave the viewport on a sheet tall enough to scroll.
 *
 * The **bar**, under a toolbar. A `sticky` row at the top of the scrollport
 * holding the title, the action and the close button: the content scrolls
 * under it rather than past it, so it is frosted — a translucent fill of the
 * sheet's own surface over a blur of whatever is beneath — behind the title,
 * while the action and the cross keep opaque fills of their own. It is the
 * scrollport's first child, not a sibling, because a sticky box stays put
 * only over the box that scrolls it; it takes its own height in flow, so the
 * content starts below it at rest. That height is at least 3.75rem and grows
 * with a title that wraps, so the scrollport's `scroll-padding-top` follows
 * it: a `ResizeObserver` writes the bar's height to `--sheet-bar` on the
 * scrollport, and focus scrolling never parks a control under it, however
 * many lines the title takes. Full-bleed, it runs the scrollport's width; the
 * scrollbar runs the scrollport's height beside it.
 *
 * In a window narrower than 20rem — a phone whose browser text is enlarged —
 * the bar scrolls with the content instead, and the action takes a line of its
 * own under the title and the close button: held at the top, it would leave no
 * room for what it names.
 *
 * And the **initial focus**, which goes to the scrollport rather than to a
 * control. Without a toolbar, `showModal()` left alone focuses the first
 * focusable thing, which is the close button — a sibling of the scrollport, so
 * the keyboard is left with nothing to scroll: its nearest scrollable ancestor
 * is the frame, then a page this component has deliberately locked. Measured
 * with focus on the button, Arrow and PageDown moved a scrollable sheet 0px;
 * with focus on the scrollport, ArrowDown 0→40px and PageDown 40→594px.
 * `autofocus` on the scrollport is how that is said to the platform — the
 * dialog's own focusing steps prefer it over the first tabbable descendant, so
 * there is no imperative `focus()` racing `showModal()` for the same frame.
 * Under a toolbar the bar's controls are inside the scrollport, first in the
 * Tab order after it.
 */
export function AnimatedModal(props: AnimatedModalProps) {
  const [open, setOpen] = createSignal(true);

  let scroller: HTMLDivElement | undefined;
  let bar: HTMLDivElement | undefined;

  onSettled(() => trackHeight(bar, scroller, "--sheet-bar"));

  onSettled(() => {
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    const previousGutter = root.style.scrollbarGutter;
    const previousOverscroll = root.style.overscrollBehavior;
    const showsScrollbar = window.innerWidth > root.clientWidth;
    root.style.overflow = "hidden";
    root.style.overscrollBehavior = "none";
    if (showsScrollbar) root.style.scrollbarGutter = "stable";
    return () => {
      root.style.overflow = previousOverflow;
      root.style.scrollbarGutter = previousGutter;
      root.style.overscrollBehavior = previousOverscroll;
    };
  });

  return (
    <Modal
      open={open()}
      onClose={() => setOpen(false)}
      afterClose={props.onClose}
      label={props.label}
      labelledBy={props.labelledBy}
      frame
      presentation="sheet"
      style={filterThemeVars(props.themeVars)}
      class="max-w-column-md h-[70dvh] min-h-[min(16rem,85dvh)] md:mb-8 md:h-[min(85vh,640px)]"
    >
      <Show when={!props.toolbar}>
        <div class="absolute top-2 right-2 z-10 flex items-center gap-1">
          <CloseButton onClick={() => setOpen(false)} />
        </div>
      </Show>
      <div
        ref={(el) => {
          scroller = el;
          props.scrollRef?.(el);
        }}
        autofocus
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scrollable region MUST be focusable or it has no keyboard (WCAG 2.1.1; axe `scrollable-region-focusable`). This rule and that one disagree by construction on scrollports, and keyboard operability wins: measured, focus elsewhere left Arrow/PageDown moving this sheet 0px.
        tabindex="0"
        class={`flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-6 [-webkit-tap-highlight-color:transparent] ${
          props.toolbar ? "scroll-pt-[var(--sheet-bar,3.75rem)]" : "scroll-pt-14 pt-8"
        } ${props.flushBottom ? "pb-0" : "pb-[max(2.5rem,env(safe-area-inset-bottom))] md:pb-10"}`}
      >
        <Show when={props.toolbar}>
          <div
            ref={(el) => (bar = el)}
            class="bg-surface/75 border-border/60 sticky top-0 z-10 -mx-6 mb-5 flex min-h-15 shrink-0 items-center gap-1 border-b py-2 pr-2 pl-6 backdrop-blur-md max-[20rem]:static max-[20rem]:flex-wrap"
          >
            <div class="mr-1 min-w-0 flex-1">{props.title}</div>
            <div class="contents empty:hidden max-[20rem]:order-last max-[20rem]:block max-[20rem]:w-full">
              {props.action}
            </div>
            <CloseButton onClick={() => setOpen(false)} />
          </div>
        </Show>
        {props.children}
      </div>
    </Modal>
  );
}

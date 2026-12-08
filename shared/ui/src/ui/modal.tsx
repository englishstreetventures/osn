/**
 * A modal dialog, built on the platform's own `<dialog>` element.
 *
 * `showModal()` supplies the focus trap, Escape, background inertness and the
 * `::backdrop`; because the element renders in the top layer it needs no
 * `z-index`, no `position` and no portal, and no ancestor `transform` can
 * capture it. `@shared/ui` also ships a Kobalte-backed `Dialog` — the decision
 * record below says which to reach for.
 *
 * ## Keep it mounted across the close
 *
 * The one thing a caller has to get right. `Modal` animates its exit, and it
 * can only do that while the element is still in the document — so drive
 * {@link ModalProps.open} and leave the component mounted:
 *
 * ```tsx
 * // Right: the modal stays, `open` moves.
 * <Modal open={sheet() !== null} onClose={() => setSheet(null)} label="…">…</Modal>
 *
 * // Wrong: `Show` unmounts the dialog the instant `sheet()` goes null, so the
 * // exit has nothing left to play and the sheet blinks away.
 * <Show when={sheet()}>{(s) => <Modal open onClose={…}>…</Modal>}</Show>
 * ```
 *
 * The wrong form is not broken — it closes, restores focus and leaves nothing
 * inert — it just loses the animation, silently.
 *
 * **The children are not mounted while it is closed.** That falls out of the
 * rule above rather than contradicting it: the `<dialog>` stays, its contents
 * do not. Without it, a modal that is merely *available* renders its body into
 * every page that offers it — which in `cire/host` meant a live invite preview
 * rendering twice, once in the sticky side pane and once inside a closed
 * dialog, competing for the same accessible name. The children mount when
 * `open` goes true and unmount once the exit has finished, so an expensive body
 * costs nothing until it is asked for and is still there to be animated away.
 *
 * @see wiki/decisions/native-dialog-over-kobalte.md
 */

import type { ComponentProps, JSX } from "@solidjs/web";
import { clsx } from "clsx";
import {
  createEffect,
  createMemo,
  createSignal,
  omit,
  onCleanup,
  onSettled,
  Show,
  untrack,
  type Accessor,
} from "solid-js";

export type ModalProps = Omit<ComponentProps<"dialog">, "open" | "onClose" | "children"> & {
  /** Whether the dialog is showing. Reactive — set it false to close. */
  open: boolean;
  /**
   * Called whenever the dialog closes, from any cause: the Escape key, a
   * backdrop click, or a form submit inside it. Treat it as the single place
   * that flips `open` back to false — the element can close itself without
   * asking, so a caller that only clears `open` in its own button handler will
   * fall out of sync with the DOM the first time someone presses Escape.
   */
  onClose: () => void;
  /**
   * The accessible name. Required rather than optional: an unnamed dialog is
   * announced as just "dialog", which tells a screen-reader user that something
   * appeared and nothing about what.
   *
   * Pass `labelledBy` instead when a visible heading already says it, so the two
   * cannot drift.
   */
  label?: string;
  /** `id` of the element naming this dialog — a visible heading, usually. Wins over {@link ModalProps.label}. */
  labelledBy?: string;
  /** Whether clicking the backdrop closes it. Default `true`; turn it off for a dialog with unsaved input. */
  dismissable?: boolean;
  /**
   * The panel is a non-scrolling frame and a child owns the scrollport.
   *
   * The default is the simple shape: the panel itself scrolls and carries the
   * padding. That breaks the moment anything has to stay put while the body
   * moves under it — a close button in the corner, a sticky action bar at the
   * foot — because a child of the scrollport scrolls away with the content, and
   * a `position: sticky` bottom bar resolves its offset against the scrollport
   * rather than its parent. `frame` drops the panel's own padding and overflow
   * so the caller can lay those out itself, and makes it a column flex
   * container, which is what lets the scrolling child shrink under the panel's
   * `max-height` (with its own `min-h-0`).
   *
   * The frame panel clips rather than hides. `overflow: clip` is not a scroll
   * container, so nothing inside it can scroll the dialog itself — which a
   * `hidden` panel accepts from `scrollIntoView` and from focus. A popover that
   * mounts its panel into the open dialog is clipped by it either way; see
   * englishstreetventures/osn#1089.
   */
  frame?: boolean;
  /**
   * Where the dialog sits and what shape that makes it. See {@link MODAL_PRESENTATION}.
   *
   * Default `centred`.
   */
  presentation?: ModalPresentation;
  /**
   * Which plane the panel is painted on. See {@link MODAL_SURFACE}.
   *
   * Defaults with the presentation: `raised` for `centred`, `surface` for
   * `sheet` and `drawer`.
   */
  surface?: ModalSurface;
  children: JSX.Element;
};

export type ModalPresentation = "centred" | "sheet" | "drawer";

export type ModalSurface = "raised" | "surface" | "ground";

/**
 * The plane the panel is painted on, as a choice rather than a `bg-` utility.
 *
 * It is separate from {@link MODAL_PRESENTATION} because the two vary
 * independently: a dialog is `raised` when it floats above the page and
 * `surface` when it is flush with an edge, but an app can want either at either
 * anchor. `ground` is the third case and a real one — a panel whose own
 * contents are cards has to sit *below* them, or the cards stop reading as
 * cards. cire's consent sheet is exactly that: its category rows are raised
 * surfaces, so the sheet behind them takes the page's own ground.
 */
const MODAL_SURFACE = {
  raised: "base:bg-ui-surface-raised",
  surface: "base:bg-ui-surface",
  ground: "base:bg-ui-ground",
} satisfies Readonly<Record<ModalSurface, string>>;

/** What each presentation paints on unless the caller says otherwise. */
const PRESENTATION_SURFACE = {
  centred: "raised",
  sheet: "surface",
  drawer: "surface",
} satisfies Readonly<Record<ModalPresentation, ModalSurface>>;

/**
 * The three places a modal can sit, as one choice rather than a handful of
 * margin, radius and max-height utilities at the call site.
 *
 * It is a variant because the classes only mean anything together. A sheet is
 * not "a centred dialog with `rounded-b-none`" — it is bottom-anchored, which
 * is what makes its bottom corners square, which is what makes its top corners
 * the thing the eye reads as a grip. Set any one of those without the others
 * and the result is a centred card with a corner missing. Five call sites
 * across three products had each spelled the combination out, and they
 * disagreed on the radius, on the breakpoint and on whether the safe-area inset
 * was accounted for.
 *
 * `sheet` reads `--ui-radius-sheet` rather than `--ui-radius-lg` so an app can
 * make that grip pronounced without touching its cards — cire's guest site
 * wants 28px there against smaller card corners.
 *
 * The surface differs on purpose too: a `centred` dialog floats above the page
 * and takes `surface-raised`, while a `sheet` or `drawer` is flush with an edge
 * and reads as part of the page, so it takes `surface`.
 */
const MODAL_PRESENTATION = {
  centred: "base:m-auto base:max-h-[85vh] base:rounded-ui-lg",
  sheet:
    "base:mt-auto base:mb-0 base:max-h-[85dvh] base:rounded-t-ui-sheet base:rounded-b-none " +
    "md:base:m-auto md:base:max-h-[85vh] md:base:rounded-ui-lg",
  drawer:
    "base:my-0 base:mr-0 base:ml-auto base:h-full base:max-h-none base:rounded-none base:border-l",
} satisfies Readonly<Record<ModalPresentation, string>>;

/**
 * The padding a non-`frame` panel carries, per presentation.
 *
 * A sheet's is not the centred dialog's with a different number: the extra room
 * at the top is where its close button sits, and the bottom is `max()`-ed
 * against `env(safe-area-inset-bottom)` because a sheet is flush with the
 * screen edge and the home indicator is drawn over it. A centred dialog is
 * nowhere near either.
 */
const MODAL_PADDING = {
  centred: "base:p-6",
  sheet: "base:px-6 base:pt-8 base:pb-[max(2.5rem,env(safe-area-inset-bottom))] md:base:pb-10",
  drawer: "base:p-6",
} satisfies Readonly<Record<ModalPresentation, string>>;

/**
 * The stylesheet `Modal` injects once per document.
 *
 * Three things live here rather than in Tailwind utilities. The backdrop is a
 * `::backdrop` pseudo-element, which cannot be targeted by a class on the
 * element; the entry/exit choreography needs `@starting-style`, which has no
 * utility form either; and the closed state has to beat every utility. All are
 * scoped to `.ui-modal` rather than to `dialog` so an app's own `<dialog>`
 * elements are left alone.
 *
 * ## A closed modal lays out nothing, whatever its classes
 *
 * The browser hides a closed `<dialog>` with one user-agent rule,
 * `dialog:not([open]) { display: none }`, and an author `display` beats a
 * user-agent rule at any specificity. `frame` is a flex column, and callers
 * pass `flex` for their own columns, so a modal kept mounted while closed would
 * lay out as a bordered, shadowed strip at the top of whatever positions it.
 * The rule below puts the platform's hiding back. This stylesheet is
 * unlayered, so it beats every utility in Tailwind's layers. It is injected
 * when the first `Modal` runs, so server-rendered markup has only the
 * user-agent rule until then: a server-rendered modal must not carry a
 * `display` utility. `[open]` stays on through the deferred exit below, so the
 * exit is still drawn.
 *
 * ## The backdrop is the contract's scrim role
 *
 * `--ui-scrim`, the role `Dialog`'s overlay reads too, so an app has one
 * backdrop for one kind of interruption. Unmapped, it is black at 50%. cire
 * maps it onto its deep ground at 72%, `color-mix(in srgb,
 * var(--ui-ground-deep) 72%, transparent)`: on its light theme a black scrim
 * reads as a hole punched in the page, and on its dark one it is nearly
 * invisible, while its own ground keeps the scrim in the family of what it
 * dims. `::backdrop` inherits from the dialog, so a mapping on `:root`
 * reaches it.
 *
 * ## Entry is pure CSS. Exit cannot be.
 *
 * Entry is `@starting-style`, which needs no JavaScript at all: the browser
 * takes the from-state at the moment the element is first rendered, or shown
 * again after `display: none`, as a closed modal is. Safari has had it since 17.5; older engines simply show the dialog immediately, which is
 * a degradation rather than a broken state.
 *
 * Exit is the part that has to be held open from JavaScript, and it is worth
 * saying exactly why, because the CSS-only answer looks like it should work.
 * `close()` removes the dialog from the top layer *immediately*, so an exit
 * transition has nothing left to paint. The platform's fix is the `overlay`
 * property with `transition-behavior: allow-discrete`, which defers that
 * removal — and `overlay` is **Chrome and Edge only**, unsupported in Safari
 * and Firefox. On the surface this component was built for, cire's guest site,
 * most traffic is mobile Safari, so a CSS-only exit would mean the dialog
 * blinking away for nearly everyone who sees it.
 *
 * So `close()` is deferred in `Modal` instead: it sets `data-closing`, lets
 * these rules run, and calls `close()` once the element's own animations have
 * finished. No `overlay`, no `allow-discrete`, and the same behaviour in every
 * engine.
 *
 * ## The durations are tokens, and the exit is the smaller move
 *
 * An app that wants different timing sets `--ui-modal-enter` / `--ui-modal-exit`
 * rather than restyling the component. The entry rises `--ui-distance-enter`
 * over 250ms (opacity) and 350ms (movement); the exit sinks the shorter
 * `--ui-distance-exit` to `--ui-scale-exit` in 150ms, and the backdrop fades
 * with it. A dialog leaving has nothing more to tell the reader, so it gets
 * out of the way sooner and travels less.
 *
 * The entry keeps its own `scale(0.98)` rather than `--ui-scale-enter`, which
 * sizes small floating panels: a full-width sheet scaled like a menu would move
 * its edges about 12px, and its rise already carries the entry.
 *
 * ## Two curves are keywords
 *
 * The exit and the backdrop's fade out run `ease-in`, which speeds up as the
 * dialog goes, and no token names it: `--ui-ease-exit`, the Kobalte overlays'
 * exit curve, slows down as they go. The backdrop's fade in runs `ease-out`,
 * gentler on a fade than `--ui-ease-out`. Each declaration carries a short
 * `motion-literal:` tag so `house/no-literal-motion` keeps it; the reason
 * lives here because this string ships to the page, and a comment in it costs
 * bytes in every app.
 */
const MODAL_STYLE = `
.ui-modal:not([open]) {
  display: none;
}

.ui-modal::backdrop {
  background-color: var(--ui-scrim, rgb(0 0 0 / 0.5));
  opacity: 0;
  /* motion-literal: exit curve */
  transition: opacity var(--ui-modal-exit, 150ms) ease-in;
}
.ui-modal[open]::backdrop {
  opacity: 1;
  /* motion-literal: fade curve */
  transition: opacity var(--ui-modal-enter, 250ms) ease-out;
}
@starting-style {
  .ui-modal[open]::backdrop { opacity: 0; }
}

.ui-modal {
  opacity: 1;
  transform: none;
  transition:
    opacity var(--ui-modal-enter, 250ms) var(--ui-ease-out, cubic-bezier(0.22, 1, 0.36, 1)),
    transform var(--ui-modal-enter, 350ms) var(--ui-ease-out, cubic-bezier(0.22, 1, 0.36, 1));
}
@starting-style {
  .ui-modal[open] {
    opacity: 0;
    transform: translateY(var(--ui-distance-enter, 24px)) scale(0.98);
  }
}

/* After \`[open]\` in source order, so it wins on equal specificity. This is the
   state \`Modal\` holds the element in while it waits for the exit to finish. */
.ui-modal[data-closing] {
  opacity: 0;
  transform: translateY(var(--ui-distance-exit, 8px)) scale(var(--ui-scale-exit, 0.98));
  /* motion-literal: exit curve */
  transition:
    opacity var(--ui-modal-exit, 150ms) ease-in,
    transform var(--ui-modal-exit, 150ms) ease-in;
}

/* \`[open]\` stays on through the exit, so without this the backdrop holds at
   full strength and drops the moment \`close()\` runs. */
.ui-modal[data-closing]::backdrop {
  opacity: 0;
  /* motion-literal: exit curve */
  transition: opacity var(--ui-modal-exit, 150ms) ease-in;
}

/* Near-zero rather than \`none\`: the exit is awaited, and a transition that was
   never started is one there is nothing to wait for. 1ms keeps the code path
   identical and the motion imperceptible. Every rule above that sets a
   transition is named here, and this block stays last, so none outranks it. */
@media (prefers-reduced-motion: reduce) {
  .ui-modal,
  .ui-modal[open],
  .ui-modal[data-closing],
  .ui-modal::backdrop,
  .ui-modal[open]::backdrop,
  .ui-modal[data-closing]::backdrop {
    transition-duration: 1ms;
  }
}
`;

let styleInjected = false;

function injectModalStyle(): void {
  // Once per document, not once per instance: several modals mounted at the
  // same time would otherwise each add an identical rule.
  if (styleInjected || typeof document === "undefined") return;
  const style = document.createElement("style");
  style.dataset.osnModal = "";
  style.textContent = MODAL_STYLE;
  document.head.append(style);
  styleInjected = true;
}

/**
 * Keep the last value a modal's body was built from, so the body survives the
 * modal's own exit.
 *
 * The case: `const [plan, setPlan] = createSignal<Plan | null>(null)`, a modal
 * open when `plan()` is set, and a body that cannot render without it.
 * Confirming sets it null — which closes the modal, correctly, and unmounts the
 * body on the same tick, so what animates away is an empty bordered box.
 *
 * ```tsx
 * const shown = heldWhileClosing(plan);
 * <Modal open={plan() !== null} onClose={() => setPlan(null)} label="…">
 *   <Show when={shown()}>{(p) => <Body plan={p()} />}</Show>
 * </Modal>
 * ```
 *
 * Only needed when the body depends on a value that goes away. A modal whose
 * contents stand on their own needs nothing: `Modal` already holds its children
 * until the exit finishes.
 */
export function heldWhileClosing<T>(
  source: Accessor<T | null | undefined>,
): Accessor<T | undefined> {
  // Only ever moves forward: a null means "closing", and the point is that the
  // previous value is still there to render while that happens.
  return createMemo<T | undefined>((prev) => source() ?? prev);
}

export function Modal(props: ModalProps) {
  const rest = omit(
    props,
    "open",
    "onClose",
    "label",
    "labelledBy",
    "dismissable",
    "frame",
    "presentation",
    "surface",
    "class",
    "children",
  );

  let ref: HTMLDialogElement | undefined;

  injectModalStyle();

  /**
   * Which close this component is currently waiting out.
   *
   * A token rather than a boolean, so a reopen during an exit can invalidate
   * the pending close without cancelling anything: the awaiting code compares
   * the token it captured against this one and does nothing if they differ.
   * Without it, opening a dialog again while it is still fading out would let
   * the old close land a moment later and shut the newly-opened dialog.
   */
  let closingToken = 0;

  /**
   * Whether the children should be in the document: open, or still animating
   * out. Separate from `open` because the exit needs a body to animate, and
   * separate from the element's own `.open` because that is DOM state read at
   * effect time rather than something the view can track.
   */
  // Seeded from `open` as the modal mounts; the effect below moves it after.
  const [rendered, setRendered] = createSignal(untrack(() => props.open));

  createEffect(
    () => props.open,
    (wanted) => {
      const dialog = ref;
      if (!dialog) return;

      // `showModal()` on an already-open dialog throws, and `close()` on a closed
      // one is a silent no-op that still fires nothing — so both directions are
      // guarded by the element's own state rather than by tracking our props.
      if (wanted) {
        // Reopening cancels any exit still in flight, and clears the attribute so
        // the entry rules apply to an element that is not still mid-fade.
        closingToken++;
        setRendered(true);
        dialog.removeAttribute("data-closing");
        if (!dialog.open) open(dialog);
      } else if (dialog.open) {
        void closeWhenAnimationsFinish(dialog);
      }
    },
  );

  /**
   * `showModal()` where the environment has it, the `open` attribute where it
   * does not.
   *
   * jsdom implements no part of `<dialog>` — `showModal` is `undefined` there,
   * not merely inert — so calling it unguarded is a `TypeError` that takes the
   * whole render down. That is a test environment rather than a browser, but
   * the same is true of any server render, and a component that throws where it
   * cannot do its best work is worse than one that degrades.
   *
   * The fallback is a non-modal dialog: visible, in the DOM, with its contents
   * reachable, and without the top layer, focus trap or Escape that the method
   * is what provides. Nothing that needs those can be asserted in such an
   * environment anyway, which is why this component's own suite is a browser
   * one.
   */
  function open(dialog: HTMLDialogElement): void {
    if (typeof dialog.showModal === "function") dialog.showModal();
    else dialog.setAttribute("open", "");
  }

  /**
   * The other half of {@link open}, and it needs its own guard for the same
   * reason: jsdom gives `<dialog>` an `open` property that reflects the
   * attribute, so `dialog.open` reads true there, while `close()` is missing
   * entirely. Every path that shuts the element goes through here — a bare
   * `ref.close()` in the unmount handler was a `TypeError` that took down the
   * whole test file it was cleaning up after, not just the modal.
   */
  function close(dialog: HTMLDialogElement): void {
    if (typeof dialog.close === "function") {
      dialog.close();
      return;
    }
    // The attribute is only half of what `close()` does. The other half is the
    // `close` event, which is the ONLY thing that tells a caller the dialog
    // shut — so without dispatching it here the fallback closes silently and
    // `open` desyncs, which is the exact failure the listener below exists to
    // prevent.
    dialog.removeAttribute("open");
    dialog.dispatchEvent(new Event("close"));
  }

  /**
   * Close the dialog, but not until whatever is animating it has finished.
   *
   * `close()` removes a dialog from the top layer immediately, so an exit
   * animation has nothing left to paint. The platform's own answer is the
   * `overlay` property with `transition-behavior: allow-discrete`, which defers
   * that removal — and `overlay` is Chrome and Edge only. Deferring the call
   * instead gets the same result in every engine.
   *
   * `getAnimations({ subtree: true })` rather than a `transitionend` listener,
   * and deliberately not tied to CSS: it returns whatever is actually running
   * on the element and its descendants, so an app animating the panel with
   * Motion One or the Web Animations API is waited out exactly the same way as
   * this component's own transitions. That is what keeps the hook
   * animation-library-agnostic without naming a library.
   */
  async function closeWhenAnimationsFinish(dialog: HTMLDialogElement): Promise<void> {
    const token = ++closingToken;
    dialog.setAttribute("data-closing", "");

    // Reading a layout property flushes the pending style change, so the exit
    // transition has actually STARTED by the time we ask what is running. Skip
    // this and `getAnimations()` comes back empty, the dialog closes on the
    // spot, and the animation this whole function exists for never plays.
    void dialog.offsetHeight;

    // Guarded for the same environments `open` and `close` are: jsdom has no
    // Web Animations API at all, so an unguarded call is a `TypeError` on the
    // close path. Nothing is animating there anyway — the element was never in
    // the top layer — so an empty list is the honest answer rather than a
    // fallback.
    //
    // An endless animation is left out. A loading spinner loops until what it
    // waits on arrives, its `finished` never settles, and waiting on it would
    // hold the dialog invisible but still modal, with the page behind it inert.
    const running =
      typeof dialog.getAnimations === "function"
        ? dialog
            .getAnimations({ subtree: true })
            .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity)
        : [];
    await Promise.allSettled(running.map((a) => a.finished));

    // A reopen, a second close, or an unmount happened while we waited. Any of
    // them owns the element now.
    if (token !== closingToken || !dialog.isConnected) return;

    dialog.removeAttribute("data-closing");
    if (dialog.open) close(dialog);
    setRendered(false);
  }

  onSettled(() => {
    const dialog = ref;
    if (!dialog) return;

    /*
     * `close` is wired here rather than as an `onClose` JSX prop.
     *
     * It does not bubble, and it is not in Solid's delegated-event list, so
     * whether a JSX handler attaches at all depends on framework internals this
     * component should not be betting on. It cost a failing test to find:
     * Escape closed the element, nothing told the caller, and `open` stayed
     * true against a closed dialog — which is exactly the desync the handler
     * exists to prevent, arriving through the handler itself.
     *
     * This fires for every close: the Escape key, `close()`, and a
     * `<form method="dialog">` submit inside it.
     */
    const handleClose = () => props.onClose();
    dialog.addEventListener("close", handleClose);
    return () => dialog.removeEventListener("close", handleClose);
  });

  onCleanup(() => {
    // A dialog unmounted while open leaves the document inert — every click
    // outside it swallowed, with nothing visible to explain why. This closes
    // straight away rather than waiting out an exit: there is nothing left to
    // animate on an element that is about to be removed, and `closingToken`
    // moving is what tells any in-flight close to stand down.
    closingToken++;
    if (ref?.open) close(ref);
  });

  return (
    // `<dialog>` is an interactive element and a click-the-backdrop-to-dismiss
    // handler is the standard way to build one; the rule reads the tag as
    // non-interactive and cannot see that. Nothing here is keyboard-only
    // functionality hidden behind a mouse event — Escape closes it, from the
    // platform, and the listener above reports that close like any other.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <dialog
      ref={ref}
      aria-label={props.labelledBy ? undefined : props.label}
      aria-labelledby={props.labelledBy}
      onClick={(event) => {
        if (props.dismissable === false) return;
        // A click on the backdrop targets the dialog ITSELF — the backdrop is a
        // pseudo-element and cannot be an event target. Comparing against
        // `currentTarget` alone would therefore also close on any click that
        // reached the dialog's own padding, so the hit-test is against the
        // element's box: outside it means the backdrop.
        if (event.target !== event.currentTarget) return;
        const box = event.currentTarget.getBoundingClientRect();
        const inside =
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom;
        if (!inside) props.onClose();
      }}
      class={clsx(
        "ui-modal",
        // No `z-index` and no `position`: a `showModal()` dialog is in the top
        // layer, above every stacking context in the document by definition.
        // `m-auto` is what centres it there — the UA default is `margin: auto`
        // on a modal dialog, and a utility that overrode it would drop the
        // dialog to the top-left corner.
        "base:w-full base:max-w-ui-sm",
        MODAL_PRESENTATION[props.presentation ?? "centred"],
        MODAL_SURFACE[props.surface ?? PRESENTATION_SURFACE[props.presentation ?? "centred"]],
        "base:border base:border-ui-hairline",
        "base:text-ui-ink base:shadow-[var(--ui-elev-2)]",
        // Two shapes, never both: see {@link ModalProps.frame}.
        // `base:p-0` rather than simply omitting the padding: the user-agent
        // stylesheet gives every `<dialog>` `padding: 1em`, and an author rule
        // is what removes it. Left out, the frame keeps a 16px band the caller
        // cannot see in its own markup — which is what put cire's sticky action
        // bar 16px above the bottom edge it is supposed to sit on.
        // `overflow-clip`, not `overflow-hidden`. A `hidden` box is still a
        // scroll container: it refuses the user a scrollbar and accepts
        // `scrollIntoView` and focus-scrolling all the same, so a focused
        // descendant the browser believes sits outside the panel slides the
        // whole dialog sideways and never slides back. `clip` is not a scroll
        // container and has no scroll offset to move. Both axes must be `clip`
        // for that — beside an `auto` axis, `clip` computes to `hidden`
        // (CSS Overflow 3 §3.1) and buys nothing.
        props.frame
          ? "base:flex base:flex-col base:overflow-clip base:p-0"
          : `base:overflow-y-auto ${MODAL_PADDING[props.presentation ?? "centred"]}`,
        props.class,
      )}
      {...rest}
    >
      <Show when={rendered()}>{props.children}</Show>
    </dialog>
  );
}

import { Portal, type JSX } from "@solidjs/web";
import { type Accessor, createContext, createMemo, onCleanup, Show, useContext } from "solid-js";

import { rootFontPx } from "../lib/root-font";

/**
 * The module shell's view bar, as a view sees it.
 *
 * A module with sub-tabs opens with one compact bar: the sub-tabs,
 * then whatever controls the open view lends it — the RSVP page's event strip
 * and search, the household list's search, the editor's mode switch. The bar
 * sticks under the top bar as the page scrolls, and it is the same bar stuck or
 * not: nothing in it changes size when it sticks (Safari has no scroll
 * anchoring to hide a jump). `cire/host/DESIGN.md` §The stuck stack.
 *
 * A view never reaches into the shell for this. It wraps its controls in
 * `<ViewBar slot="end">` (the sub-tabs' own row) or `<ViewBar slot="row2">`
 * (a second row, drawn only when something fills it), and the bar portals them
 * into its mounts. The controls keep the view's own owner, so their signals,
 * context and cleanup are the view's.
 *
 * Rendered with no shell around it — a view alone in a test, or a module with
 * no bar — a `ViewBar` draws its children where it stands. It never falls back
 * to `document.body`, which is where Solid's `Portal` goes with no mount.
 */

export type ViewBarSlot = "end" | "row2";

export interface ViewBarContextValue {
  /** Where a slot's controls go; `undefined` while the module draws no bar. */
  mount: (slot: ViewBarSlot) => HTMLElement | undefined;
  /** The module panel's inline size in px, `null` until first measured. */
  panelWidth: Accessor<number | null>;
  /**
   * Ask the shell to keep the panel at least a screen tall until the view's
   * data has arrived, so a sub-tab change made deep in a long list cannot
   * clamp the page while the new view loads. Returns the release; call it
   * once, on ready or on cleanup, whichever comes first.
   */
  hold: () => () => void;
  /**
   * Ask the shell to stop drawing its own sub-tabs while the view draws its
   * own way between views in their place — the invite builder's one pill and
   * menu on a phone. The tabs stay in the document, hidden, so the panel they
   * name keeps its name. Returns the release; until a view asks, and if it
   * never mounts, the tabs show, so a view still loading or one that failed
   * can always be left.
   */
  replaceTabs: () => () => void;
}

export const ViewBarContext = createContext<ViewBarContextValue | null>(null);

/** The shell's bar, or `undefined` for a view drawn alone. */
export function useViewBar(): ViewBarContextValue | undefined {
  return useContext(ViewBarContext) ?? undefined;
}

/**
 * Controls a view lends the module's view bar.
 *
 * In a mount, the controls sit in one wrapper `div` of their own, which every
 * mount flattens with `[&>div]:contents`: the wrapper keeps the mount's rule
 * off the view's own top-level elements, and a mount holding a view's portal
 * is never `:empty`, even while the controls draw nothing.
 */
export function ViewBar(props: { slot: ViewBarSlot; children: JSX.Element }) {
  const bar = useViewBar();
  const mount = () => bar?.mount(props.slot);
  return (
    <Show when={mount()} fallback={props.children} keyed>
      {(el) => (
        <Portal mount={el}>
          <div>{props.children}</div>
        </Portal>
      )}
    </Show>
  );
}

/**
 * Whether a view draws its narrow layout, from the width the module panel has.
 *
 * Each view names the narrowest panel its wide layout fits in (`minRem`), and
 * goes narrow below it. It comes back only once the panel is a rem wider than
 * that, so a panel resized across the line does not flip on every pixel; a
 * minimum that has itself just changed is a new line, with no such rem. A
 * page-scrolling table is clipped rather than scrolled, so a view that draws
 * one must never draw it narrower than its columns: the minimum is the sum of
 * those columns.
 *
 * Alone — no shell — the answer is `alone()`, a prop the view's caller sets,
 * so a layout test chooses the variant outright.
 *
 * `known()` is false until the shell has measured the panel: a view renders
 * nothing list-shaped before then, so it never draws the wrong variant first.
 */
interface CompactLayout {
  /** Draw the narrow layout. */
  compact: Accessor<boolean>;
  /** The panel has been measured, so `compact` is the real answer. */
  known: Accessor<boolean>;
}

export function createCompact(minRem: () => number, alone: () => boolean): CompactLayout {
  const bar = useViewBar();
  if (!bar) return { compact: alone, known: () => true };
  const drawn = createMemo<{ compact: boolean; min: number }>(
    (was = { compact: false, min: Number.NaN }) => {
      const width = bar.panelWidth();
      if (width === null) return was;
      const rem = rootFontPx();
      const min = minRem() * rem;
      const slack = was.compact && was.min === min ? rem : 0;
      return { compact: width < min + slack, min };
    },
  );
  return {
    compact: createMemo(() => drawn().compact),
    known: () => bar.panelWidth() !== null,
  };
}

/**
 * Whether the module panel is at least `rem` wide, in the reader's own rem.
 * False alone, with no shell, and until the panel is measured. It has none of
 * {@link createCompact}'s slack, so use it where changing layout costs the
 * reader nothing.
 */
export function createAtLeast(rem: number): Accessor<boolean> {
  const bar = useViewBar();
  return createMemo(() => (bar?.panelWidth() ?? 0) >= rem * rootFontPx());
}

/** Whether a planning page has room for a side column beside its list. */
export const createPane = (): Accessor<boolean> => createAtLeast(48);

/**
 * Hold the panel open until `ready()` says the view's data is in. A no-op
 * outside a shell. Released on cleanup too, so a view torn down mid-load never
 * strands the panel at a screen's height.
 */
export function holdUntilReady(): () => void {
  const release = useViewBar()?.hold();
  let done = false;
  const ready = () => {
    if (done) return;
    done = true;
    release?.();
  };
  onCleanup(ready);
  return ready;
}

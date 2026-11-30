import { clsx } from "@shared/ui/lib/utils";
import { A, useLocation } from "@solidjs/router";
import { For } from "solid-js";

import { isNavActive, NAV_ITEMS } from "./nav";

// `NAV_ITEMS.length` is a plain `number`, so the key is open at runtime and
// the contract is an index signature rather than a closed union.
interface GridColumnClasses {
  readonly [count: number]: string;
}

// Equal cells, but never narrower than a cell's own label: below about
// 355px "Connections" is wider than a fifth of the screen, and an equal cell
// would push it off the left edge. Its cell takes the room it needs and the
// others share the rest, every one still at least 56px wide at 320px.
const GRID_COLS: GridColumnClasses = {
  4: "grid-cols-[repeat(4,minmax(min-content,1fr))]",
  5: "grid-cols-[repeat(5,minmax(min-content,1fr))]",
};

const gridCols = (count: number): string =>
  Object.hasOwn(GRID_COLS, count) ? GRID_COLS[count]! : GRID_COLS[4]!;

/**
 * The mobile shell's primary navigation: a fixed bottom tab bar, rendered
 * below `md` only (the desktop rail takes over above it). Fixed positioning
 * keeps it clear of the scroll container; the scroll column pads itself with
 * `pb-nav` so content never hides behind the bar.
 */
export function MobileNav() {
  const location = useLocation();

  return (
    <nav
      aria-label="Primary"
      class="border-border bg-background pb-safe px-safe fixed inset-x-0 bottom-0 z-40 border-t md:hidden"
    >
      {/* Column count is derived, not hardcoded, but Tailwind only sees static
          class names — so `GRID_COLS` above is the allow-list of supported
          counts. A sixth NAV_ITEM means adding
          `6: "grid-cols-[repeat(6,minmax(min-content,1fr))]"` there. */}
      <div class={clsx("grid h-14", gridCols(NAV_ITEMS.length))}>
        <For each={NAV_ITEMS}>
          {(item) => {
            const active = () => isNavActive(location.pathname, item.href);
            // The label is text a reader needs, so a resting tab writes it in
            // secondary ink; the icon alone rests in `text-subtle`, as the
            // rail's does. The current tab draws a 2px bar along its top edge
            // as well as full ink, as `SectionTabs` underlines its current
            // tab, so ink is not the only mark. The cells run edge to edge,
            // so the focus ring is drawn inside the cell, where the screen
            // cannot clip it.
            return (
              <A
                href={item.href}
                aria-current={active() ? "page" : undefined}
                // Named by the whole label where the bar shows a shorter word.
                aria-label={item.shortLabel ? item.label : undefined}
                class={clsx(
                  "active:bg-muted/60 flex flex-col items-center justify-center gap-1 border-t-2 transition-ui-colors focus-visible:-outline-offset-2",
                  active()
                    ? "border-foreground text-foreground"
                    : "text-muted-foreground border-transparent",
                )}
              >
                <item.icon class={clsx("h-5 w-5", !active() && "text-subtle")} />
                <span class="text-meta leading-none font-medium">
                  {item.shortLabel ?? item.label}
                </span>
              </A>
            );
          }}
        </For>
      </div>
    </nav>
  );
}

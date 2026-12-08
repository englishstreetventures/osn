import { clsx } from "@shared/ui/lib/utils";
import { A, useLocation } from "@solidjs/router";
import { For } from "solid-js";

import { isNavActive, NAV_ITEMS } from "./nav";

interface GridColumnClasses {
  readonly [count: number]: string;
}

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
      <div class={clsx("grid h-14", gridCols(NAV_ITEMS.length))}>
        <For each={NAV_ITEMS}>
          {(item) => {
            const active = () => isNavActive(location.pathname, item.href);
            return (
              <A
                href={item.href}
                aria-current={active() ? "page" : undefined}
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

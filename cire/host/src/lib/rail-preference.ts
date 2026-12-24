/**
 * "Did this organiser open the module rail, or collapse it to its icons?" — one
 * value in `localStorage`, per browser. With no choice made the window decides:
 * the rail is icons while the page beside it would be cramped.
 *
 * Per browser rather than per wedding or per account: the choice is about the
 * screen in front of the organiser, not about the wedding on it. A second tab
 * picks a change up the next time it loads; nothing listens for `storage`.
 *
 * Storage is best-effort, and every failure reads as no choice made. A page with no storage throws a `TypeError` on the call;
 * private-mode Safari throws on `setItem`; a browser with site data blocked
 * throws on reaching `localStorage` at all. Each access sits inside a `try`,
 * which catches all three, rather than behind a `typeof` guard, which stops
 * only the first.
 */

export const RAIL_PREFERENCE_KEY = "cire.host.rail";

/** What the organiser chose, or `null` while the window decides. */
export type RailChoice = "collapsed" | "expanded" | null;

/** The organiser's last choice. Never throws. */
export function readRailChoice(): RailChoice {
  try {
    const stored = globalThis.localStorage.getItem(RAIL_PREFERENCE_KEY);
    return stored === "collapsed" || stored === "expanded" ? stored : null;
  } catch {
    return null;
  }
}

/** Remember the choice, or forget it with `null`. Never throws. */
export function writeRailChoice(choice: RailChoice): void {
  try {
    if (choice === null) globalThis.localStorage.removeItem(RAIL_PREFERENCE_KEY);
    else globalThis.localStorage.setItem(RAIL_PREFERENCE_KEY, choice);
  } catch {}
}

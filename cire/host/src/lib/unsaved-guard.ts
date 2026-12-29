import type { DashboardRoute } from "./dashboard-route";

/**
 * A tiny cross-component "unsaved changes" registry. A form with local edit
 * buffers (the invite builder, the guests editor, the Events page) registers a
 * dirty-check while mounted; the dashboard's SPA navigation
 * (`OrganiserApp.setRoute`) asks `confirmNavigation({ next })` before switching
 * views, so an organiser can't lose a half-written invite to a stray module
 * click. Browser `beforeunload` (tab close / reload) is the registering
 * component's own responsibility — this guard only covers in-app navigation,
 * and browser Back/Forward deliberately bypasses it (re-pushing a vetoed
 * history entry is worse than the loss it prevents).
 *
 * A form that stays mounted across several routes — the invite builder across
 * the Invite module's four views — says which with `keeps`, so moving between
 * them never asks. A form about something other than the invite brings its own
 * words with `message`, and one with a save under way hears with `left` that
 * its page is being left. That comes before the next page is on the screen,
 * which can be a while after where its code is still being fetched.
 *
 * One guard at a time is enough: only one write surface is mounted per route.
 */

type DirtyCheck = () => boolean;

interface Guard {
  isDirty: DirtyCheck;
  keeps?: (next: DashboardRoute) => boolean;
  message?: () => string;
  left?: () => void;
}

let activeGuard: Guard | null = null;

/** Register a dirty-check, and optionally the routes the form stays mounted on
 *  and the question it asks, read as it is asked. `left` is called as a move
 *  goes ahead, asked about or not. Returns the unregister
 *  function — call it in `onCleanup` so an unmounted form can never veto
 *  navigation. */
export function registerUnsavedGuard(
  isDirty: DirtyCheck,
  keeps?: (next: DashboardRoute) => boolean,
  message?: () => string,
  left?: () => void,
): () => void {
  const guard: Guard = { isDirty, keeps, message, left };
  activeGuard = guard;
  return () => {
    if (activeGuard === guard) activeGuard = null;
  };
}

/** True when navigation may proceed: no guard, a clean form, a move to a route
 *  the form stays mounted on, or the user explicitly confirmed discarding their
 *  edits. Without `next` the move is never one the form keeps. The question is
 *  the caller's `message`, else the form's own, else the invite's. */
export function confirmNavigation(
  options: { message?: string; next?: DashboardRoute } = {},
): boolean {
  const guard = activeGuard;
  if (!guard) return true;
  if (options.next && guard.keeps?.(options.next)) return true;
  const goes =
    !guard.isDirty() ||
    typeof window === "undefined" ||
    window.confirm(
      options.message ??
        guard.message?.() ??
        "You have unsaved invite changes. Leave without saving?",
    );
  if (goes) guard.left?.();
  return goes;
}

/**
 * Pin the viewport the dietary picker asks about, for the `@cire/ui` and
 * `@cire/invites` suites. `cire/host/tests/test-support/viewport.ts` is a copy.
 *
 * The picker forks on a `matchMedia` query: narrow renders its checkboxes
 * inline, wide collapses them behind a popover trigger. happy-dom answers
 * `matchMedia` from a 1024px window, so a test that opens a form holding the
 * picker and reaches straight for a checkbox finds a button instead, and the
 * failure reads as "the control is missing" rather than "the control is closed".
 *
 * A whole `MediaQueryList` rather than `{ matches }` alone: the picker
 * subscribes with `addEventListener`, and a stub without one throws at mount.
 *
 * Always restore in an `afterEach`. The window is shared across every test in a
 * file, and a leaked viewport silently changes every later assertion.
 */
export function mockViewport(wide: boolean): () => void {
  const original = window.matchMedia;
  window.matchMedia = ((query: string) => ({
    matches: wide,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
    addListener: () => {},
    removeListener: () => {},
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}

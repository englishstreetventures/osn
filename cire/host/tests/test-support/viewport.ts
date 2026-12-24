/**
 * Pin the viewport the dietary picker asks about: narrow renders its checkboxes
 * inline, wide collapses them behind a popover trigger. Always restore in an
 * `afterEach`; the window is shared across every test in a file.
 *
 * A twin of `cire/ui/tests/test-support/viewport.ts`, which says why it stubs a
 * whole `MediaQueryList`. Deliberately a copy: a `unit` test here reads no file
 * outside this package (`tests/repo-inputs.test.ts`).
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

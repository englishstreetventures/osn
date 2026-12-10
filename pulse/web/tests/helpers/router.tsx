import type { JSX } from "@solidjs/web";
import { type RenderResult } from "@tools/solid-testing";
import { renderAt, type MemoryHistory } from "@tools/solid-testing/router";

/**
 * Renders a component under an in-memory router at `/`, so tests can exercise
 * components that use `@solidjs/router` primitives (`<a>`, `useParams`,
 * etc.) without mounting the full App routing tree.
 *
 * Pass a factory that returns the JSX under test. The factory is
 * mounted as the single route component, which keeps Solid's reactive
 * scope correct (critical — calling the factory eagerly outside the
 * router context is what broke the old render pattern).
 *
 * Usage:
 *   const { getByText } = renderRouted(() => <MyComponent />);
 */
export function renderRouted(
  component: () => JSX.Element,
): RenderResult & { history: MemoryHistory } {
  return renderAt("/", [{ path: "*", component }]);
}

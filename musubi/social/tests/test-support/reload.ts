import { cleanup } from "@tools/solid-testing";

/**
 * Stands in for a reloaded or discarded tab: the browser runs no cleanup and
 * keeps `sessionStorage`, so what it held is put back over what disposing the
 * test's page left. `cleanup()` alone stands for leaving the page.
 */
export function reloadTab(): void {
  const held = Object.entries({ ...sessionStorage });
  cleanup();
  sessionStorage.clear();
  for (const [key, value] of held) sessionStorage.setItem(key, String(value));
}

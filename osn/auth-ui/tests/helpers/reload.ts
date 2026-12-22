import { cleanup } from "@tools/solid-testing";

/**
 * Stands in for a reloaded or discarded tab. The browser drops the page
 * without disposing it, so no cleanup runs and `sessionStorage` comes back as
 * it was. A test page has to be disposed, whose cleanups do run, so what the
 * storage held as the page went is put back over what they left.
 *
 * Unmounting alone stands for the other way a page goes: a navigation.
 */
export function reloadTab(): void {
  const held = new Map<string, string>();
  for (let at = 0; at < sessionStorage.length; at += 1) {
    const key = sessionStorage.key(at);
    if (key !== null) held.set(key, sessionStorage.getItem(key) ?? "");
  }
  cleanup();
  sessionStorage.clear();
  for (const [key, value] of held) sessionStorage.setItem(key, value);
}

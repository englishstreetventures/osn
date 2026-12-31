/**
 * What `read` returns one task after the page next hears Escape. Ask for it
 * before the press, and await it after: `userEvent.keyboard` can return later
 * than a sheet's 150ms exit has ended, so a test that reads the sheet then
 * finds it already closed.
 */
export function onEscape<T>(read: () => T): Promise<T> {
  return new Promise((resolve) => {
    const heard = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      window.removeEventListener("keydown", heard, true);
      setTimeout(() => resolve(read()), 0);
    };
    window.addEventListener("keydown", heard, true);
  });
}

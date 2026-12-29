import { fireEvent } from "@tools/solid-testing";

/**
 * Closes a dialog as a browser does when the page did not ask: `open` goes
 * first, then the `close` event fires. jsdom has no `close()` of its own.
 */
export function browserCloses(dialog: HTMLDialogElement): void {
  dialog.removeAttribute("open");
  fireEvent(dialog, new Event("close"));
}

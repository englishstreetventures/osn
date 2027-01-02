import { userEvent } from "vitest/browser";

/**
 * Presses Escape and returns what `read` returned one task after the page heard
 * it. The page does the reading, because `userEvent.keyboard` can return after a
 * short exit has ended, and a test that looks then finds the panel gone. Throws
 * when the page never hears the key, and leaves no listener behind.
 */
export async function readAfterEscape<T>(read: () => T): Promise<T> {
  const listening = new AbortController();
  let reading: Promise<T> | undefined;
  window.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || reading) return;
      reading = new Promise<void>((resolve) => setTimeout(resolve, 0)).then(read);
    },
    { capture: true, signal: listening.signal },
  );
  try {
    await userEvent.keyboard("{Escape}");
  } finally {
    listening.abort();
  }
  if (!reading) throw new Error("Escape was pressed, but the page never heard it");
  return reading;
}

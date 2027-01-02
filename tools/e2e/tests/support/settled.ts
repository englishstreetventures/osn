import type { Page } from "@playwright/test";

// WARNING: wait on a ResizeObserver, not on requestAnimationFrame: the suite clock makes that a timer, which runs whether or not the browser has drawn the page at its new size.
const drawn = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<void>((done) => {
        const watch = new ResizeObserver(() => {
          watch.disconnect();
          done();
        });
        watch.observe(document.documentElement);
      }),
  );

/** Resolves once the browser has drawn `page` at the size it was last given. */
export async function settled(page: Page): Promise<void> {
  await drawn(page);
  await drawn(page);
}

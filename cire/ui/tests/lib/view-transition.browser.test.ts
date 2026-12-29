import { afterEach, expect, it } from "vitest";

import { endIfStalled, STALL_MS } from "../../src/lib/view-transition";
import { deferred } from "../test-support/deferred";

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

let box: HTMLElement;
let release = () => {};

afterEach(() => {
  release();
  box.remove();
});

// WARNING: a pending update is how the browser itself stops a page; it draws nothing until a skip, or for four seconds.
function stalled(update: () => void) {
  const held = deferred<void>();
  const changed = deferred<void>();
  const real = document.startViewTransition(async () => {
    update();
    changed.resolve();
    await held.promise;
  });
  const transition = {
    updateCallbackDone: changed.promise,
    ready: real.ready,
    finished: real.finished,
    skipTransition: () => real.skipTransition(),
  } as unknown as ViewTransition;
  return { transition, free: held.resolve };
}

it("B1: a stalled page draws again, and hears a resize, once the bound has passed", async () => {
  box = document.createElement("div");
  box.style.cssText = "width:100px;height:100px";
  document.body.append(box);
  const sizes: number[] = [];
  const watch = new ResizeObserver(([entry]) => sizes.push(entry!.contentRect.height));
  watch.observe(box);
  await expect.poll(() => sizes).toEqual([100]);

  const { transition, free } = stalled(() => (box.textContent = "the new view"));
  release = free;
  endIfStalled(transition);
  await transition.updateCallbackDone;
  const from = performance.now();
  box.style.height = "300px";
  let drawn = false;
  requestAnimationFrame(() => (drawn = true));

  await wait(STALL_MS / 2);
  expect([drawn, sizes], "the page is stopped, as in a stall").toEqual([false, [100]]);

  await expect.poll(() => drawn, { timeout: STALL_MS * 2 }).toBe(true);
  expect(performance.now() - from, "well inside the browser's own four seconds").toBeLessThan(
    2_000,
  );
  await expect.poll(() => sizes).toEqual([100, 300]);
  expect(box.textContent).toBe("the new view");
  expect(document.activeViewTransition).toBeNull();
  free();
  await transition.finished;
  watch.disconnect();
});

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { STALL_MS } from "../../src/lib/view-transition";
import { deferred } from "../test-support/deferred";

const turn = () => new Promise((resolve) => setImmediate(resolve));

beforeEach(() => {
  vi.resetModules();
  const matchMedia = (media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  vi.stubGlobal("matchMedia", matchMedia);
  (window as unknown as { matchMedia: unknown }).matchMedia = matchMedia;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (document as { startViewTransition?: unknown }).startViewTransition;
  localStorage.clear();
});

it("S6: a theme fade that stalls is skipped, and presses reach the page again", async () => {
  const finished = deferred<void>();
  const skipTransition = vi.fn(() => finished.resolve());
  Object.defineProperty(document, "startViewTransition", {
    configurable: true,
    value: (update: () => void) => {
      update();
      return {
        updateCallbackDone: Promise.resolve(),
        ready: new Promise<void>(() => {}),
        finished: finished.promise,
        skipTransition,
      };
    },
  });
  const { createPreferences } = await import("../../src/lib/theme");
  const { setThemePreference } = createPreferences({
    themeKey: "test.theme",
    hapticsKey: "test.haptics",
  });
  const heard = vi.fn();
  document.documentElement.addEventListener("pointerdown", heard);
  const press = () =>
    document.documentElement.dispatchEvent(
      new Event("pointerdown", { bubbles: true, cancelable: true }),
    );

  setThemePreference("light", { fade: true });
  await turn();
  press();
  expect(heard, "a press mid-fade is dropped").not.toHaveBeenCalled();

  vi.advanceTimersByTime(STALL_MS);
  expect(skipTransition).toHaveBeenCalledOnce();
  await turn();
  press();
  expect(heard).toHaveBeenCalledOnce();
  document.documentElement.removeEventListener("pointerdown", heard);
});

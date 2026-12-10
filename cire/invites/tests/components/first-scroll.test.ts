import { createRoot, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createFirstScroll } from "../../src/components/first-scroll";

function scrollPageTo(y: number) {
  window.scrollY = y;
  window.dispatchEvent(new Event("scroll"));
  flush();
}

const flushMount = () => Promise.resolve();

afterEach(() => {
  window.scrollY = 0;
  vi.restoreAllMocks();
});

describe("createFirstScroll", () => {
  it("turns true on the first scroll down the page", async () => {
    await createRoot(async (dispose) => {
      const scrolled = createFirstScroll();
      await flushMount();
      scrollPageTo(1);
      expect(scrolled()).toBe(true);
      dispose();
    });
  });

  it("ignores a scroll event that leaves the page at the top", async () => {
    await createRoot(async (dispose) => {
      const scrolled = createFirstScroll();
      await flushMount();
      scrollPageTo(0);
      scrollPageTo(-40);
      expect(scrolled()).toBe(false);
      dispose();
    });
  });

  it("stays true after the guest scrolls back to the top", async () => {
    await createRoot(async (dispose) => {
      const scrolled = createFirstScroll();
      await flushMount();
      scrollPageTo(300);
      scrollPageTo(0);
      expect(scrolled()).toBe(true);
      dispose();
    });
  });

  it("is true at mount when the page is already scrolled", async () => {
    window.scrollY = 500;
    await createRoot(async (dispose) => {
      const scrolled = createFirstScroll();
      await flushMount();
      expect(scrolled()).toBe(true);
      dispose();
    });
  });

  it("stops listening once it has latched", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    await createRoot(async (dispose) => {
      createFirstScroll();
      await flushMount();
      const added = add.mock.calls.find(([type]) => type === "scroll");
      scrollPageTo(10);
      expect(remove).toHaveBeenCalledWith("scroll", added?.[1]);
      dispose();
    });
  });

  it("listens passively and stops listening when its owner is disposed", async () => {
    const add = vi.spyOn(window, "addEventListener");
    const remove = vi.spyOn(window, "removeEventListener");
    await createRoot(async (dispose) => {
      createFirstScroll();
      await flushMount();
      const call = add.mock.calls.find(([type]) => type === "scroll");
      expect(call?.[2]).toEqual({ passive: true });
      dispose();
      expect(remove).toHaveBeenCalledWith("scroll", call?.[1]);
    });
  });

  it("adds no listener when the page is already scrolled at mount", async () => {
    window.scrollY = 500;
    const add = vi.spyOn(window, "addEventListener");
    await createRoot(async (dispose) => {
      createFirstScroll();
      await flushMount();
      expect(add.mock.calls.some(([type]) => type === "scroll")).toBe(false);
      dispose();
    });
  });
});

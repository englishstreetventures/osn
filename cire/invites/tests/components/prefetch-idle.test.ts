import { afterEach, describe, expect, it, vi } from "vitest";

import { prefetchOnIdle } from "../../src/components/prefetch-idle";

type IdleWindow = Omit<typeof globalThis, "requestIdleCallback" | "cancelIdleCallback"> & {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

const win = globalThis as IdleWindow;

afterEach(() => {
  delete win.requestIdleCallback;
  delete win.cancelIdleCallback;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const pageIs = (state: DocumentReadyState) =>
  vi.spyOn(document, "readyState", "get").mockReturnValue(state);

describe("prefetchOnIdle", () => {
  it("runs the loader via requestIdleCallback when available", () => {
    const idle = vi.fn((cb: () => void) => {
      cb();
      return 1;
    });
    win.requestIdleCallback = idle;
    const load = vi.fn(() => Promise.resolve());

    prefetchOnIdle(load);

    expect(idle).toHaveBeenCalledOnce();
    expect(load).toHaveBeenCalledOnce();
  });

  it("passes a timeout so a permanently busy page still prefetches", () => {
    const idle = vi.fn((_cb: () => void, _opts?: { timeout: number }) => 1);
    win.requestIdleCallback = idle;

    prefetchOnIdle(() => Promise.resolve());

    expect(idle.mock.calls[0]?.[1]).toEqual({ timeout: 3000 });
  });

  it("asks for an idle moment only once the page has loaded", () => {
    pageIs("interactive");
    const idle = vi.fn(() => 1);
    win.requestIdleCallback = idle;

    prefetchOnIdle(() => Promise.resolve());
    expect(idle).not.toHaveBeenCalled();

    window.dispatchEvent(new Event("load"));
    window.dispatchEvent(new Event("load"));
    expect(idle).toHaveBeenCalledOnce();
  });

  it("cancel before the page has loaded never asks for an idle moment", () => {
    pageIs("interactive");
    const idle = vi.fn(() => 1);
    win.requestIdleCallback = idle;

    prefetchOnIdle(() => Promise.resolve())();
    window.dispatchEvent(new Event("load"));

    expect(idle).not.toHaveBeenCalled();
  });

  it("cancel after the page has loaded gives the idle moment back", () => {
    pageIs("interactive");
    win.requestIdleCallback = () => 42;
    const cancelIdle = vi.fn();
    win.cancelIdleCallback = cancelIdle;

    const cancel = prefetchOnIdle(() => Promise.resolve());
    window.dispatchEvent(new Event("load"));
    cancel();

    expect(cancelIdle).toHaveBeenCalledWith(42);
  });

  describe("without requestIdleCallback (Safari, which has it off by default)", () => {
    it("waits for the page's load event, however long it takes, and runs once", () => {
      vi.useFakeTimers();
      pageIs("interactive");
      const load = vi.fn(() => Promise.resolve());

      prefetchOnIdle(load);
      vi.advanceTimersByTime(60_000);
      expect(load).not.toHaveBeenCalled();

      window.dispatchEvent(new Event("load"));
      window.dispatchEvent(new Event("load"));
      vi.advanceTimersByTime(0);
      expect(load).toHaveBeenCalledOnce();
    });

    it("runs at once, off the current task, when the page has already loaded", () => {
      vi.useFakeTimers();
      pageIs("complete");
      const load = vi.fn(() => Promise.resolve());

      prefetchOnIdle(load);
      expect(load).not.toHaveBeenCalled();

      vi.advanceTimersByTime(0);
      expect(load).toHaveBeenCalledOnce();
    });

    it.each(["interactive", "complete"] as const)(
      "cancel stops a prefetch still to run on a page that is %s",
      (state) => {
        vi.useFakeTimers();
        pageIs(state);
        const load = vi.fn(() => Promise.resolve());

        prefetchOnIdle(load)();
        window.dispatchEvent(new Event("load"));
        vi.advanceTimersByTime(60_000);

        expect(load).not.toHaveBeenCalled();
      },
    );
  });

  it("cancel forwards to cancelIdleCallback on the idle path", () => {
    win.requestIdleCallback = () => 42;
    const cancel = vi.fn();
    win.cancelIdleCallback = cancel;

    prefetchOnIdle(() => Promise.resolve())();

    expect(cancel).toHaveBeenCalledWith(42);
  });

  it("swallows a failed prefetch — it is a hint, never a dependency", async () => {
    win.requestIdleCallback = (cb) => {
      cb();
      return 1;
    };
    const onUnhandled = vi.fn();
    process.on("unhandledRejection", onUnhandled);

    expect(() => prefetchOnIdle(() => Promise.reject(new Error("chunk 404")))).not.toThrow();
    await new Promise((r) => setTimeout(r, 0));

    process.off("unhandledRejection", onUnhandled);
    expect(onUnhandled).not.toHaveBeenCalled();
  });
});

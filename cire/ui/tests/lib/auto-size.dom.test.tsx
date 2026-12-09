import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AUTO_SIZE_CAP, autoSizeAnimates, createAutoSize } from "../../src/lib/auto-size";

class FakeResizeObserver {
  static live: FakeResizeObserver[] = [];
  disconnected = false;
  constructor(readonly cb: () => void) {
    FakeResizeObserver.live.push(this);
  }
  observe() {}
  unobserve() {}
  disconnect() {
    this.disconnected = true;
  }
  static fire() {
    for (const o of FakeResizeObserver.live) if (!o.disconnected) o.cb();
  }
}

const originalRect = Element.prototype.getBoundingClientRect;

let contentHeight = 0;

let contentWidth = 320;

beforeEach(() => {
  FakeResizeObserver.live = [];
  contentHeight = 0;
  contentWidth = 320;
  vi.stubGlobal("ResizeObserver", FakeResizeObserver);
  Element.prototype.getBoundingClientRect = function () {
    const h = contentHeight;
    const w = contentWidth;
    return { left: 0, top: 0, width: w, height: h, right: w, bottom: h, x: 0, y: 0 } as DOMRect;
  };
});

afterEach(() => {
  cleanup();
  Element.prototype.getBoundingClientRect = originalRect;
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("autoSizeAnimates", () => {
  it("never animates the first measure", () => {
    expect(autoSizeAnimates(null, 120)).toBe(false);
  });

  it("snaps when either end is taller than the cap", () => {
    expect(autoSizeAnimates(120, AUTO_SIZE_CAP + 1)).toBe(false);
    expect(autoSizeAnimates(AUTO_SIZE_CAP + 1, 120)).toBe(false);
  });

  it("animates a move that ends exactly at the cap, from exactly the cap", () => {
    expect(autoSizeAnimates(120, AUTO_SIZE_CAP)).toBe(true);
    expect(autoSizeAnimates(AUTO_SIZE_CAP, 120)).toBe(true);
  });

  it("takes the cap as a parameter", () => {
    expect(autoSizeAnimates(100, 200, 150)).toBe(false);
    expect(autoSizeAnimates(100, 200, 400)).toBe(true);
  });
});

function mount(height: number, cap?: number) {
  contentHeight = height;
  let size: ReturnType<typeof createAutoSize>;
  const utils = render(() => {
    size = createAutoSize(cap);
    return (
      <div ref={size.frame} data-testid="frame">
        <div ref={size.content} data-testid="content" />
      </div>
    );
  });
  return {
    ...utils,
    size: size!,
    frame: () => utils.getByTestId("frame"),
    content: () => utils.getByTestId("content"),
  };
}

function resizeTo(height: number) {
  contentHeight = height;
  FakeResizeObserver.fire();
}

function endTransition(el: Element, propertyName: string, bubbles = true) {
  el.dispatchEvent(Object.assign(new Event("transitionend", { bubbles }), { propertyName }));
}

describe("createAutoSize", () => {
  it("holds nothing at rest", () => {
    const { frame } = mount(120);
    expect(frame().style.height).toBe("");
    expect(frame().style.overflow).toBe("");
    expect(frame().style.transition).toBe("");
  });

  it("clips and takes a height while it is moving", () => {
    const { frame } = mount(120);
    resizeTo(180);
    expect(frame().style.height).toBe("180px");
    expect(frame().style.overflow).toBe("hidden");
    expect(frame().style.transition).toContain("height");
    expect(frame().style.transition).toContain("var(--dur-base)");
  });

  it("stays clipped for a transition that belongs to something inside it", () => {
    const { frame, content } = mount(120);
    resizeTo(180);
    endTransition(content(), "opacity");
    expect(frame().style.height).toBe("180px");
    endTransition(content(), "height");
    expect(frame().style.height).toBe("180px");
  });

  it("stays clipped for its own transition of anything but height", () => {
    const { frame } = mount(120);
    resizeTo(180);
    endTransition(frame(), "opacity", false);
    expect(frame().style.height).toBe("180px");
    endTransition(frame(), "height", false);
    expect(frame().style.height).toBe("");
  });

  it("writes nothing when the height did not change", () => {
    const { frame } = mount(120);
    resizeTo(120);
    expect(frame().style.height).toBe("");
    expect(frame().style.overflow).toBe("");
  });

  it("starts the next move from where the last one was, with one backstop", () => {
    vi.useFakeTimers();
    const { frame } = mount(120);
    resizeTo(180);
    vi.advanceTimersByTime(500);
    resizeTo(240);
    expect(frame().style.height).toBe("240px");
    vi.advanceTimersByTime(500);
    expect(frame().style.height).toBe("240px");
    vi.advanceTimersByTime(400);
    expect(frame().style.height).toBe("");
  });

  it("leaves no backstop to fire once the component has gone", () => {
    vi.useFakeTimers();
    const { frame } = mount(120);
    resizeTo(180);
    const el = frame();
    cleanup();
    expect(vi.getTimerCount()).toBe(0);
    endTransition(el, "height", false);
    expect(el.style.height).toBe("180px");
  });

  it("lets go at once when a change past the cap comes mid-move", () => {
    const { frame } = mount(120);
    resizeTo(180);
    expect(frame().style.overflow).toBe("hidden");
    resizeTo(AUTO_SIZE_CAP + 400);
    expect(frame().style.height).toBe("");
    expect(frame().style.overflow).toBe("");
  });

  it("snaps when the width changed too, because that is a reflow", () => {
    const { frame } = mount(120);
    contentWidth = 240;
    resizeTo(180);
    expect(frame().style.height).toBe("");
    expect(frame().style.overflow).toBe("");
  });

  it("animates again once the width has settled", () => {
    const { frame } = mount(120);
    contentWidth = 240;
    resizeTo(180);
    resizeTo(210);
    expect(frame().style.height).toBe("210px");
  });

  it("does not measure a frame that has left the document", () => {
    const { size, content } = mount(120);
    content().remove();
    resizeTo(0);
    expect(size.height()).toBe(120);
  });

  it("stops observing, and stops listening, when the component goes away", () => {
    const { frame } = mount(120);
    const el = frame();
    const removed = vi.spyOn(el, "removeEventListener");
    cleanup();
    expect(FakeResizeObserver.live.every((o) => o.disconnected)).toBe(true);
    expect(removed).toHaveBeenCalledWith("transitionend", expect.any(Function));
  });
});

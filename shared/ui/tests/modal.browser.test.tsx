import { render } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { commands } from "vitest/browser";

import { Modal } from "../src/ui/modal";

import "./test-support/tailwind.css";

function mount(props: { dismissable?: boolean; frame?: boolean } = {}) {
  const [open, setOpen] = createSignal(true);
  const result = render(() => (
    <Modal open={open()} onClose={() => setOpen(false)} label="Test dialog" {...props}>
      <button type="button">inside</button>
    </Modal>
  ));
  const el = result.container.querySelector("dialog");
  if (!el) throw new Error("no dialog rendered");
  return { ...result, open, setOpen, dialog: () => el };
}

function transitions(dialog: HTMLDialogElement): CSSTransition[] {
  return dialog
    .getAnimations({ subtree: true })
    .filter((a): a is CSSTransition => a instanceof CSSTransition);
}

const onBackdrop = (t: CSSTransition) =>
  (t.effect as KeyframeEffect).pseudoElement === "::backdrop";
const ofPanel = (t: CSSTransition, property: string) =>
  !onBackdrop(t) && t.transitionProperty === property;
const duration = (t: CSSTransition) => Number(t.effect!.getTiming().duration);
const keyframes = (t: CSSTransition) => (t.effect as KeyframeEffect).getKeyframes();

function matrix(transform: string): DOMMatrix {
  const probe = document.createElement("div");
  probe.style.transform = transform;
  document.body.append(probe);
  const resolved = getComputedStyle(probe).transform;
  probe.remove();
  return new DOMMatrix(resolved);
}

describe("Modal", () => {
  it("frame: the panel is not a scroll container, so nothing inside can slide it", async () => {
    const { dialog } = mount({ frame: true });
    const el = dialog();

    const strip = document.createElement("div");
    strip.style.cssText = "width:4000px;height:20px";
    const far = document.createElement("span");
    far.style.cssText = "display:inline-block;margin-left:3900px;width:10px;height:10px";
    strip.append(far);
    el.append(strip);

    const style = getComputedStyle(el);
    expect([style.overflowX, style.overflowY]).toEqual(["clip", "clip"]);

    far.scrollIntoView();
    await new Promise(requestAnimationFrame);
    expect(el.scrollLeft).toBe(0);
  });

  it("opens modally rather than as an inline dialog", () => {
    const { dialog } = mount();
    expect(dialog().open).toBe(true);
    expect(dialog().matches(":modal")).toBe(true);
  });

  it("makes the page behind it inert", () => {
    const outside = document.createElement("button");
    outside.textContent = "outside";
    document.body.append(outside);

    mount();
    let clicked = false;
    outside.addEventListener("click", () => (clicked = true));
    outside.click();

    outside.focus();
    expect(document.activeElement).not.toBe(outside);
    expect(clicked).toBe(true);

    outside.remove();
  });

  it("moves focus into the dialog when it opens", () => {
    const { getByText, dialog } = mount();
    expect(dialog().contains(document.activeElement)).toBe(true);
    expect(getByText("inside")).toBeTruthy();
  });

  it("gives the focus to the control marked autofocus when it opens from closed", async () => {
    const [open, setOpen] = createSignal(false);
    const { getByText, container } = render(() => (
      <Modal open={open()} onClose={() => setOpen(false)} label="Test dialog">
        <button type="button">first</button>
        <input aria-label="wanted" autofocus />
      </Modal>
    ));
    const dialog = container.querySelector("dialog");
    if (!dialog) throw new Error("no dialog rendered");

    for (const round of [1, 2]) {
      setOpen(true);
      flush();
      await vi.waitFor(() =>
        expect(document.activeElement, `opening ${round}`).toBe(
          getByText("first").nextElementSibling,
        ),
      );
      setOpen(false);
      flush();
      while (dialog.open) await new Promise((r) => requestAnimationFrame(r));
    }
  });

  it("tells the caller when the element closes itself, so `open` cannot desync", async () => {
    const { open, dialog } = mount();
    dialog().close();
    await vi.waitFor(() => expect(open()).toBe(false));
  });

  it("reopens after closing, rather than throwing", async () => {
    const { setOpen, dialog } = mount();
    setOpen(false);
    flush();
    while (dialog().open) await new Promise((r) => requestAnimationFrame(r));

    setOpen(true);
    flush();
    expect(dialog().matches(":modal")).toBe(true);
  });

  it("closes when the backdrop is clicked, but not when its own padding is", () => {
    const { open, dialog } = mount();
    const box = dialog().getBoundingClientRect();

    dialog().dispatchEvent(
      new MouseEvent("click", {
        bubbles: true,
        clientX: Math.round(box.left + 4),
        clientY: Math.round(box.top + 4),
      }),
    );
    flush();
    expect(open()).toBe(true);

    dialog().dispatchEvent(
      new MouseEvent("click", { bubbles: true, clientX: Math.round(box.left - 20), clientY: 10 }),
    );
    flush();
    expect(open()).toBe(false);
  });

  it("ignores backdrop clicks when `dismissable` is false", () => {
    const { open, dialog } = mount({ dismissable: false });
    dialog().dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 2, clientY: 2 }));
    flush();
    expect(open()).toBe(true);
  });

  it("paints a backdrop, through the `::backdrop` rule it injects", () => {
    const { dialog } = mount();
    const backdrop = getComputedStyle(dialog(), "::backdrop").backgroundColor;
    expect(backdrop).not.toBe("");
    expect(backdrop).not.toBe("rgba(0, 0, 0, 0)");
  });

  it("paints the backdrop with `--ui-scrim` where an app maps it", () => {
    document.documentElement.style.setProperty("--ui-scrim", "rgb(1 2 3 / 0.25)");
    try {
      const { dialog } = mount();
      expect(getComputedStyle(dialog(), "::backdrop").backgroundColor).toBe("rgba(1, 2, 3, 0.25)");
    } finally {
      document.documentElement.style.removeProperty("--ui-scrim");
    }
  });

  it("paints the backdrop black at 50% where no app maps the scrim", () => {
    const { dialog } = mount();
    expect(getComputedStyle(dialog(), "::backdrop").backgroundColor).toBe("rgba(0, 0, 0, 0.5)");
  });

  it("carries an accessible name", () => {
    const { dialog } = mount();
    expect(dialog().getAttribute("aria-label")).toBe("Test dialog");
  });

  it("prefers `labelledBy` over `label`, so a visible heading cannot drift from it", () => {
    const { container } = render(() => (
      <>
        <h2 id="title">Delete profile</h2>
        <Modal open onClose={() => {}} label="ignored" labelledBy="title">
          body
        </Modal>
      </>
    ));
    const el = container.querySelector("dialog");
    expect(el?.getAttribute("aria-labelledby")).toBe("title");
    expect(el?.getAttribute("aria-label")).toBeNull();
  });

  it("needs no z-index, because the top layer is above every stacking context", () => {
    const trap = document.createElement("div");
    trap.style.transform = "translateZ(0)";
    trap.style.zIndex = "2147483647";
    trap.style.position = "relative";
    document.body.append(trap);

    render(
      () => (
        <Modal open onClose={() => {}} label="Trapped?">
          body
        </Modal>
      ),
      { container: trap },
    );

    const el = trap.querySelector("dialog") as HTMLDialogElement;
    expect(el.matches(":modal")).toBe(true);
    expect(getComputedStyle(el).zIndex).toBe("auto");

    const box = el.getBoundingClientRect();
    const top = document.elementFromPoint(
      Math.round(box.left + box.width / 2),
      Math.round(box.top + box.height / 2),
    );
    expect(el.contains(top)).toBe(true);

    trap.remove();
  });
});

describe("Modal — the defaults a caller inherits", () => {
  const paint = (value: string) => {
    const probe = document.createElement("div");
    probe.style.backgroundColor = value;
    document.body.append(probe);
    const computed = getComputedStyle(probe).backgroundColor;
    probe.remove();
    return computed;
  };

  it("a centred panel: at most 30rem wide, 24px in, capped at 85vh, on the raised surface", () => {
    const { dialog } = mount();
    const style = getComputedStyle(dialog());
    expect(style.maxWidth).toBe(`${30 * 16}px`);
    expect([style.paddingTop, style.paddingRight, style.paddingBottom, style.paddingLeft]).toEqual([
      "24px",
      "24px",
      "24px",
      "24px",
    ]);
    expect(style.maxHeight).toBe(`${Math.round(window.innerHeight * 0.85 * 100) / 100}px`);
    expect(style.overflowY).toBe("auto");
    expect(style.backgroundColor).toBe(paint("var(--color-ui-surface-raised)"));
  });

  it("a frame: no padding, clipped, a column", () => {
    const { dialog } = mount({ frame: true });
    const style = getComputedStyle(dialog());
    expect(style.paddingTop).toBe("0px");
    expect(style.overflowY).toBe("clip");
    expect(style.flexDirection).toBe("column");
  });
});

describe("Modal — the exit", () => {
  async function waitForClosed(dialog: HTMLDialogElement, budgetMs = 2000) {
    const deadline = performance.now() + budgetMs;
    while (dialog.open) {
      if (performance.now() > deadline) throw new Error("dialog never closed");
      await new Promise((r) => requestAnimationFrame(r));
    }
  }

  it("stays open, and in the top layer, while the exit runs", async () => {
    const { setOpen, dialog } = mount();
    setOpen(false);
    flush();

    await new Promise((r) => requestAnimationFrame(r));
    expect(dialog().open).toBe(true);
    expect(dialog().matches(":modal")).toBe(true);
    expect(dialog().hasAttribute("data-closing")).toBe(true);

    await waitForClosed(dialog());
  });

  it("closes once the exit finishes, and tells the caller", async () => {
    const { open, setOpen, dialog } = mount();
    setOpen(false);
    flush();
    await waitForClosed(dialog());

    expect(dialog().open).toBe(false);
    expect(dialog().hasAttribute("data-closing")).toBe(false);
    expect(open()).toBe(false);
  });

  it("lets a reopen during the exit win, rather than the stale close landing", async () => {
    const { setOpen, dialog } = mount();
    setOpen(false);
    flush();
    await new Promise((r) => requestAnimationFrame(r));
    setOpen(true);
    flush();

    expect(dialog().hasAttribute("data-closing")).toBe(false);
    await new Promise((r) => setTimeout(r, 400));
    expect(dialog().open).toBe(true);
    expect(dialog().matches(":modal")).toBe(true);
  });

  it("stays open when it is reopened before the last close's event has fired", async () => {
    const told = vi.fn();
    const after = vi.fn();
    const [open, setOpen] = createSignal(true);
    const { container } = render(() => (
      <Modal
        open={open()}
        onClose={() => {
          told();
          setOpen(false);
        }}
        afterClose={after}
        label="Test dialog"
      >
        <button type="button">inside</button>
      </Modal>
    ));
    const el = container.querySelector("dialog")!;
    const close = el.close.bind(el);
    const reopened = new Promise<void>((resolve) => {
      el.close = () => {
        el.close = close;
        close();
        queueMicrotask(() => {
          setOpen(true);
          flush();
          resolve();
        });
      };
    });
    const event = new Promise((resolve) => el.addEventListener("close", resolve, { once: true }));
    setOpen(false);
    flush();
    await reopened;
    expect(el.matches(":modal")).toBe(true);
    await event;
    flush();

    expect(el.hasAttribute("data-closing")).toBe(false);
    expect(el.matches(":modal")).toBe(true);
    expect(el.textContent).toBe("inside");
    expect([told, after].map((call) => call.mock.calls.length)).toEqual([0, 0]);
  });

  it("exits sooner than it enters", async () => {
    const { setOpen, dialog } = mount();
    const entry = transitions(dialog());
    expect(entry.length).toBeGreaterThan(0);
    await Promise.all(entry.map((t) => t.finished));
    setOpen(false);
    flush();
    const exit = transitions(dialog());
    expect(exit.length).toBeGreaterThan(0);
    expect(Math.max(...exit.map(duration))).toBeLessThan(Math.min(...entry.map(duration)));
    await waitForClosed(dialog());
  });

  it("sinks to the exit tokens, a shorter way than it rose", async () => {
    const { setOpen, dialog } = mount();
    const rise = transitions(dialog()).find((t) => ofPanel(t, "transform"));
    expect(rise).toBeDefined();
    const from = matrix(String(keyframes(rise!)[0]!.transform));
    await Promise.all(transitions(dialog()).map((t) => t.finished));
    setOpen(false);
    flush();
    const sink = transitions(dialog()).find((t) => ofPanel(t, "transform"));
    expect(sink).toBeDefined();
    const to = matrix(String(keyframes(sink!).at(-1)!.transform));
    const tokens = matrix("translateY(var(--ui-distance-exit)) scale(var(--ui-scale-exit))");
    expect(to.a).toBeCloseTo(tokens.a, 5);
    expect(to.d).toBeCloseTo(tokens.d, 5);
    expect(to.f).toBeCloseTo(tokens.f, 5);
    expect(to.f).toBeGreaterThan(0);
    expect(to.f).toBeLessThan(from.f);
    await waitForClosed(dialog());
  });

  it("moves by the distance and scale tokens, not numbers of its own", async () => {
    const root = document.documentElement.style;
    root.setProperty("--ui-distance-enter", "40px");
    root.setProperty("--ui-distance-exit", "3px");
    root.setProperty("--ui-scale-exit", "0.7");
    try {
      const { setOpen, dialog } = mount();
      const rise = transitions(dialog()).find((t) => ofPanel(t, "transform"));
      expect(rise).toBeDefined();
      expect(matrix(String(keyframes(rise!)[0]!.transform)).f).toBeCloseTo(40, 5);
      await Promise.all(transitions(dialog()).map((t) => t.finished));
      setOpen(false);
      flush();
      const sink = transitions(dialog()).find((t) => ofPanel(t, "transform"));
      expect(sink).toBeDefined();
      const to = matrix(String(keyframes(sink!).at(-1)!.transform));
      expect(to.f).toBeCloseTo(3, 5);
      expect(to.a).toBeCloseTo(0.7, 5);
      expect(to.d).toBeCloseTo(0.7, 5);
      await waitForClosed(dialog());
    } finally {
      root.removeProperty("--ui-distance-enter");
      root.removeProperty("--ui-distance-exit");
      root.removeProperty("--ui-scale-exit");
    }
  });

  it("fades its backdrop out with the panel", async () => {
    const { setOpen, dialog } = mount();
    await Promise.all(transitions(dialog()).map((t) => t.finished));
    setOpen(false);
    flush();
    const backdrop = transitions(dialog()).find(onBackdrop);
    const panel = transitions(dialog()).find((t) => ofPanel(t, "opacity"));
    expect(backdrop, "the backdrop does not fade").toBeDefined();
    expect(Number(keyframes(backdrop!).at(-1)!.opacity)).toBe(0);
    expect(duration(backdrop!)).toBe(duration(panel!));
    await waitForClosed(dialog());
  });

  it("waits out an animation this component did not start", async () => {
    const { setOpen, dialog } = mount();
    const slow = dialog().animate([{ opacity: 1 }, { opacity: 0 }], { duration: 600 });

    setOpen(false);
    flush();
    await new Promise((r) => setTimeout(r, 300));
    expect(dialog().open).toBe(true);

    await slow.finished.catch(() => {});
    await waitForClosed(dialog());
    expect(dialog().open).toBe(false);
  });

  it("closes past an endless animation inside it, such as a loading spinner", async () => {
    const { setOpen, dialog } = mount();
    const spinner = document.createElement("span");
    dialog().append(spinner);
    spinner.animate([{ transform: "rotate(0)" }, { transform: "rotate(1turn)" }], {
      duration: 1000,
      iterations: Infinity,
    });

    setOpen(false);
    flush();
    await waitForClosed(dialog());
    expect(dialog().open).toBe(false);
  });

  it("closes past a paused animation inside it, once the wait it was given runs out", async () => {
    const { open, setOpen, dialog } = mount();
    const stuck = dialog().animate([{ opacity: 1 }, { opacity: 0 }], { duration: 200 });
    stuck.pause();

    setOpen(false);
    flush();
    await waitForClosed(dialog(), 1000);

    expect(dialog().open).toBe(false);
    expect(open()).toBe(false);
  });

  it("does not leave the page inert when it unmounts mid-exit", async () => {
    const { setOpen, unmount, dialog } = mount();
    const el = dialog();
    setOpen(false);
    flush();
    await new Promise((r) => requestAnimationFrame(r));
    unmount();

    expect(el.open).toBe(false);
  });
});

describe("Modal — while closed", () => {
  function mountClosed(props: { frame?: boolean; class?: string }) {
    const [open, setOpen] = createSignal(false);
    const result = render(() => (
      <div style={{ position: "relative", width: "800px", height: "200px" }}>
        <Modal open={open()} onClose={() => setOpen(false)} label="Closed dialog" {...props}>
          <button type="button">inside</button>
        </Modal>
      </div>
    ));
    const el = result.container.querySelector("dialog");
    if (!el) throw new Error("no dialog rendered");
    return { ...result, open, setOpen, dialog: el };
  }

  const laysOutNothing = (dialog: HTMLDialogElement) => {
    expect(getComputedStyle(dialog).display).toBe("none");
    expect(dialog.getClientRects()).toHaveLength(0);
  };

  it("frame: lays out nothing while closed, opens as a column, and lays out nothing after its exit", async () => {
    const { setOpen, dialog } = mountClosed({ frame: true });
    laysOutNothing(dialog);

    setOpen(true);
    flush();
    expect(dialog.matches(":modal")).toBe(true);
    expect(getComputedStyle(dialog).display).toBe("flex");
    const entry = dialog.getAnimations().map((a) => (a as CSSTransition).transitionProperty);
    expect(new Set(entry)).toEqual(new Set(["opacity", "transform"]));

    setOpen(false);
    flush();
    await new Promise((r) => requestAnimationFrame(r));
    expect(dialog.hasAttribute("data-closing")).toBe(true);
    expect(getComputedStyle(dialog).display).toBe("flex");
    await vi.waitFor(() => expect(dialog.open).toBe(false));

    laysOutNothing(dialog);
  });

  it("a caller's own `flex` does not show it while closed", () => {
    const { dialog } = mountClosed({ class: "flex flex-col gap-4" });
    expect(getComputedStyle(dialog).display).toBe("none");
    expect(dialog.getClientRects()).toHaveLength(0);
  });
});

describe("Modal under prefers-reduced-motion", () => {
  const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
    (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
      options,
    );

  it("fades in on its own entry time, and does not rise", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { dialog } = mount();
    const runs = transitions(dialog()).filter((t) => !onBackdrop(t));

    expect(runs.map((t) => t.transitionProperty)).toEqual(["opacity"]);
    expect(duration(runs[0]!)).toBe(250);
    expect(getComputedStyle(dialog()).transform).toBe("none");
  });

  it("fades out, its backdrop with it, on its own exit time, and does not sink", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { dialog, setOpen } = mount();
    await Promise.all(transitions(dialog()).map((t) => t.finished));
    setOpen(false);
    flush();
    const runs = transitions(dialog());
    const panel = runs.filter((t) => !onBackdrop(t));
    const backdrop = runs.find(onBackdrop);

    expect(panel.map((t) => t.transitionProperty)).toEqual(["opacity"]);
    expect(duration(panel[0]!)).toBe(150);
    expect(backdrop).toBeDefined();
    expect(duration(backdrop!)).toBe(150);
    expect(getComputedStyle(dialog()).transform).toBe("none");
    await vi.waitFor(() => expect(dialog().open).toBe(false));
  });

  it("still closes, and still tells the caller", async () => {
    await emulate({ reducedMotion: "reduce" });
    const { dialog, open, setOpen } = mount();

    setOpen(false);
    flush();
    await vi.waitFor(() => {
      expect(dialog().open).toBe(false);
      expect(open()).toBe(false);
    });
  });
});

import { render, screen } from "@tools/solid-testing";
import { createSignal, flush, For } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Input } from "../src/ui/input";
import { Label } from "../src/ui/label";
import { Modal, useModalClose, type ModalSurface } from "../src/ui/modal";
import { ModalClose, ModalFooter, ModalHeader, ModalTitle } from "../src/ui/modal-parts";
import { emulateMedia, frames } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/modal-parts.browser.test.tsx/${name}.png`;

const FADE = 16;
const LABEL = 24;

function Done() {
  const close = useModalClose();
  return (
    <button type="button" onClick={() => close?.()}>
      Done
    </button>
  );
}

function open(options: {
  fields: number;
  surface?: ModalSurface;
  scrollerFill?: string;
  onCloseClick?: (event: MouseEvent) => void;
}) {
  const [shown, setShown] = createSignal(true);
  const onClose = vi.fn(() => setShown(false));
  const result = render(() => (
    <Modal
      open={shown()}
      onClose={onClose}
      labelledBy="parts-title"
      surface={options.surface}
      frame
      class="max-h-[85dvh] max-w-lg"
    >
      <div
        data-testid="scroller"
        class="min-h-0 flex-1 overflow-y-auto"
        style={options.scrollerFill ? { "background-color": options.scrollerFill } : undefined}
      >
        <ModalHeader>
          <ModalTitle id="parts-title">Edit organisation</ModalTitle>
          <ModalClose aria-label="Close" onClick={options.onCloseClick}>
            ×
          </ModalClose>
        </ModalHeader>
        <div class="flex flex-col gap-4 p-4">
          <For each={Array.from({ length: options.fields }, (_, i) => i + 1)}>
            {(n) => (
              <div class="flex flex-col gap-1">
                <Label for={`field-${n}`}>Field {n}</Label>
                <Input id={`field-${n}`} />
              </div>
            )}
          </For>
        </div>
        <ModalFooter>
          <Done />
        </ModalFooter>
      </div>
    </Modal>
  ));
  const panel = result.container.querySelector("dialog")!;
  const scroller = result.getByTestId("scroller");
  return { ...result, panel, scroller, shown, setShown, onClose };
}

async function settled(panel: HTMLElement, title = "Edit organisation") {
  await frames(1);
  for (const run of panel.getAnimations({ subtree: true })) {
    if (run.timeline instanceof DocumentTimeline) run.finish();
  }
  await frames(2);
  return screen.getByRole("heading", { name: title }).parentElement!;
}

const fade = (header: HTMLElement) => Number(getComputedStyle(header, "::after").opacity);

async function scrollTo(panel: HTMLElement, top: number) {
  panel.scrollTop = top;
  await frames(2);
}

const end = (panel: HTMLElement) => panel.scrollHeight - panel.clientHeight;

describe("ModalHeader in a box that scrolls", () => {
  it("stays at the top of the panel as the body scrolls", async () => {
    await page.viewport(390, 844);
    const { panel, scroller } = open({ fields: 24 });
    const header = await settled(panel);
    expect(end(scroller)).toBeGreaterThan(200);
    for (const top of [end(scroller) / 2, end(scroller)]) {
      await scrollTo(scroller, top);
      const edge = scroller.getBoundingClientRect().top;
      expect(Math.abs(header.getBoundingClientRect().top - edge)).toBeLessThanOrEqual(0.5);
    }
    await page.screenshot({ path: shot("390-end") });
  });

  it("draws no fade at rest, brings it in over the first 16px, and holds it", async () => {
    await page.viewport(390, 844);
    const { panel, scroller } = open({ fields: 24 });
    const header = await settled(panel);
    expect(fade(header)).toBe(0);
    await scrollTo(scroller, FADE / 2);
    expect(fade(header)).toBeGreaterThan(0.25);
    expect(fade(header)).toBeLessThan(0.75);
    for (const top of [FADE, end(scroller)]) {
      await scrollTo(scroller, top);
      expect(fade(header)).toBe(1);
    }
    expect(getComputedStyle(header).borderBottomColor).toBe("rgba(0, 0, 0, 0)");
    await page.screenshot({ path: shot("390-scrolled") });
  });

  it.each(["raised", "surface", "ground"] as const)(
    "fills the header and its fade with the panel's own %s",
    async (surface) => {
      await page.viewport(390, 844);
      const { panel, scroller } = open({ fields: 24, surface });
      const header = await settled(panel);
      await scrollTo(scroller, end(scroller) / 2);
      const fill = getComputedStyle(panel).backgroundColor;
      const band = getComputedStyle(header, "::after");
      expect(getComputedStyle(header).backgroundColor).toBe(fill);
      expect(band.backgroundColor).toBe(fill);
      expect(band.maskImage).toMatch(/^linear-gradient\(/);
      expect(band.pointerEvents).toBe("none");
      expect(band.height).toBe(`${FADE}px`);
    },
  );

  it("keeps a field focused backwards, and its label, clear of the header and the fade", async () => {
    await page.viewport(390, 844);
    const { panel, scroller } = open({ fields: 24 });
    const header = await settled(panel);
    const padding = Number.parseFloat(getComputedStyle(scroller).scrollPaddingTop);
    expect(padding).toBeCloseTo(header.getBoundingClientRect().height + FADE + LABEL, 0);
    const field = document.getElementById("field-6")!;
    await scrollTo(
      scroller,
      scroller.scrollTop +
        field.getBoundingClientRect().top -
        header.getBoundingClientRect().bottom,
    );
    document.getElementById("field-7")!.focus({ preventScroll: true });
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(field);
    await frames(2);
    const label = document.querySelector(`label[for="${field.id}"]`)!;
    expect(label.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      header.getBoundingClientRect().bottom + FADE - 0.5,
    );
  });

  it("leaves its scrolling box bare once it unmounts", async () => {
    await page.viewport(390, 844);
    const { panel, scroller, setShown } = open({ fields: 24 });
    await settled(panel);
    expect(scroller.style.getPropertyValue("scroll-timeline")).not.toBe("");
    expect(scroller.style.getPropertyValue("background-color")).toBe("inherit");
    setShown(false);
    flush();
    await vi.waitFor(() => expect(panel.open).toBe(false));
    expect(scroller.style.getPropertyValue("scroll-timeline")).toBe("");
    expect(scroller.style.getPropertyValue("scroll-padding-top")).toBe("");
    expect(scroller.style.getPropertyValue("background-color")).toBe("");
  });

  it("keeps a fill its scrolling box has of its own, and paints the header with it", async () => {
    await page.viewport(390, 844);
    const { panel, scroller } = open({ fields: 24, scrollerFill: "rgb(10, 20, 30)" });
    const header = await settled(panel);
    expect(getComputedStyle(scroller).backgroundColor).toBe("rgb(10, 20, 30)");
    expect(getComputedStyle(header).backgroundColor).toBe("rgb(10, 20, 30)");
  });
});

describe("ModalHeader on a panel that fits", () => {
  it.each(["no-preference", "reduce"] as const)(
    "draws no fade and no line (motion: %s)",
    async (reducedMotion) => {
      await emulateMedia({ reducedMotion });
      await page.viewport(1280, 800);
      const { panel, scroller } = open({ fields: 2 });
      const header = await settled(panel);
      expect(end(scroller)).toBeLessThanOrEqual(0);
      expect(fade(header)).toBe(0);
      await page.screenshot({ path: shot(`1280-fits-${reducedMotion}`) });
    },
  );
});

describe("ModalHeader on a frame whose child scrolls", () => {
  it("draws no fade when only the child scrolls", async () => {
    await page.viewport(390, 600);
    const [shown] = createSignal(true);
    render(() => (
      <Modal open={shown()} onClose={() => {}} labelledBy="frame-title" frame class="max-h-[85dvh]">
        <ModalHeader>
          <ModalTitle id="frame-title">Guest list</ModalTitle>
        </ModalHeader>
        <div data-testid="list" class="min-h-0 flex-1 overflow-y-auto p-4">
          <For each={Array.from({ length: 60 }, (_, i) => i)}>{(n) => <p>Guest {n}</p>}</For>
        </div>
      </Modal>
    ));
    const panel = document.querySelector("dialog")!;
    const header = await settled(panel, "Guest list");
    const list = screen.getByTestId("list");
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
    list.scrollTop = list.scrollHeight;
    await frames(2);
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(fade(header)).toBe(0);
  });
});

describe("closing a Modal with a header", () => {
  it.each([0, 8])(
    "reaches `close` from a scroll of %ipx, though the fade never finishes",
    async (top) => {
      await page.viewport(390, 844);
      const { panel, scroller, setShown } = open({ fields: 24 });
      await settled(panel);
      await scrollTo(scroller, top);
      const started = performance.now();
      setShown(false);
      flush();
      await vi.waitFor(() => expect(panel.open).toBe(false), { timeout: 1500 });
      expect(performance.now() - started).toBeLessThan(1000);
    },
  );
});

describe("ModalTitle, ModalClose and useModalClose", () => {
  it("names the dialog from its title", async () => {
    await page.viewport(1280, 800);
    const { panel } = open({ fields: 2 });
    await settled(panel);
    expect(screen.getByRole("dialog", { name: "Edit organisation" })).toBe(panel);
  });

  it.each(["Close", "Done"])(
    "asks to close from the %s button: the exit plays and `onClose` runs once",
    async (name) => {
      await page.viewport(1280, 800);
      const { panel, onClose } = open({ fields: 2 });
      await settled(panel);
      const closed = new Promise((resolve) =>
        panel.addEventListener("close", resolve, { once: true }),
      );
      await userEvent.click(screen.getByRole("button", { name }));
      expect(onClose).toHaveBeenCalledTimes(1);
      await frames(1);
      expect(panel.open).toBe(true);
      expect(panel.hasAttribute("data-closing")).toBe(true);
      await closed;
      expect(panel.open).toBe(false);
      expect(onClose).toHaveBeenCalledTimes(1);
    },
  );

  it("leaves the dialog open when the close button's own handler prevents it", async () => {
    await page.viewport(1280, 800);
    const { panel, onClose } = open({
      fields: 2,
      onCloseClick: (event) => event.preventDefault(),
    });
    await settled(panel);
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await frames(1);
    expect(onClose).not.toHaveBeenCalled();
    expect(panel.hasAttribute("data-closing")).toBe(false);
  });

  it("gives no close outside a Modal", () => {
    let close: (() => void) | undefined = () => {};
    render(() => {
      close = useModalClose();
      return null;
    });
    expect(close).toBeUndefined();
  });
});

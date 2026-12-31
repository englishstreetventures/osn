import { cleanup, render } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/page.css";
import { AnimatedModal } from "../../src/components/AnimatedModal";
import { setBrowserText } from "../test-support/browser-text";
import { onEscape } from "../test-support/on-escape";

describe("the guest sheet, in a real engine", () => {
  afterEach(() => {
    cleanup();
    document.documentElement.style.overflow = "";
    document.documentElement.style.scrollbarGutter = "";
    document.documentElement.style.overscrollBehavior = "";
  });

  const afterTheCloseEvent = () => new Promise((resolve) => setTimeout(resolve, 0));

  it("opens modally, in the top layer", () => {
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    expect(getByRole("dialog").matches(":modal")).toBe(true);
  });

  it("enters from the panel's starting style, rising and fading in", () => {
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    const entry = getByRole("dialog")
      .getAnimations()
      .map((a) => (a as CSSTransition).transitionProperty);
    expect(new Set(entry)).toEqual(new Set(["opacity", "transform"]));
  });

  it.each([false, true])(
    "lands focus on the scroll container, so the keyboard can scroll the sheet (toolbar: %s)",
    (toolbar) => {
      const { getByRole } = render(() =>
        toolbar ? (
          <AnimatedModal
            onClose={() => {}}
            labelledBy="sheet-title"
            toolbar
            title={
              <h2 id="sheet-title" tabindex="-1">
                Mehndi
              </h2>
            }
            action={<button type="button">Give RSVP</button>}
          >
            <p>body</p>
          </AnimatedModal>
        ) : (
          <AnimatedModal onClose={() => {}} label="Event details">
            <p>body</p>
          </AnimatedModal>
        ),
      );

      const scroller = getByRole("dialog").lastElementChild;
      expect(document.activeElement).toBe(scroller);
    },
  );

  it("plays the exit on Escape, then says so once, without the caller wiring a key handler", async () => {
    let say = () => {};
    const told = new Promise<void>((resolve) => {
      say = resolve;
    });
    const onClose = vi.fn(() => say());
    const { getByRole } = render(() => (
      <AnimatedModal onClose={onClose} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));
    const dialog = getByRole("dialog") as HTMLDialogElement;
    const midExit = onEscape(() => ({
      open: dialog.open,
      closing: dialog.hasAttribute("data-closing"),
      told: onClose.mock.calls.length,
    }));

    await userEvent.keyboard("{Escape}");

    expect(await midExit).toEqual({ open: true, closing: true, told: 0 });
    await told;
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(dialog.open).toBe(false);
  });

  it("returns focus to whatever opened it", async () => {
    const trigger = document.createElement("button");
    trigger.textContent = "Respond";
    document.body.append(trigger);
    trigger.focus();

    const { getByRole, unmount } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <button type="button">Inside</button>
      </AnimatedModal>
    ));
    expect(document.activeElement).not.toBe(trigger);

    getByRole("dialog");
    unmount();
    await afterTheCloseEvent();

    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("caps the panel at 480 real pixels, on both sides of the root-size step", () => {
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    expect(getComputedStyle(getByRole("dialog")).maxWidth).toBe("480px");
  });
  it("keeps the page behind it still while the sheet is open, and lets it scroll again after", async () => {
    const tall = document.createElement("div");
    tall.style.height = "4000px";
    document.body.append(tall);
    try {
      window.scrollTo(0, 0);
      const { getByRole, unmount } = render(() => (
        <AnimatedModal onClose={() => {}} label="Event details">
          <p>body</p>
        </AnimatedModal>
      ));

      await userEvent.wheel(getByRole("button", { name: "Close" }), { delta: { y: 600 } });
      await userEvent.wheel(getByRole("dialog"), { delta: { y: 600 } });
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(window.scrollY).toBe(0);
      expect(getComputedStyle(document.documentElement).overscrollBehaviorY).toBe("none");

      unmount();
      expect(document.documentElement.style.overflow).toBe("");
      expect(getComputedStyle(document.documentElement).overscrollBehaviorY).toBe("auto");
      await userEvent.wheel(tall, { delta: { y: 600 } });
      await new Promise((resolve) => setTimeout(resolve, 100));
      expect(window.scrollY).toBeGreaterThan(0);
    } finally {
      tall.remove();
      window.scrollTo(0, 0);
    }
  });

  const rootGutter = () => {
    const root = document.documentElement;
    const { overflow, scrollbarGutter } = root.style;
    const open = document.body.getBoundingClientRect().width;
    root.style.overflow = "hidden";
    root.style.scrollbarGutter = "stable";
    const locked = document.body.getBoundingClientRect().width;
    root.style.overflow = overflow;
    root.style.scrollbarGutter = scrollbarGutter;
    return open - locked;
  };

  it("gives the page its full width back when the sheet closes", () => {
    const root = document.documentElement;
    const width = () => document.body.getBoundingClientRect().width;
    const before = width();
    const gutter = rootGutter();
    vi.stubGlobal("innerWidth", root.clientWidth + 15);
    try {
      const { unmount } = render(() => (
        <AnimatedModal onClose={() => {}} label="Event details">
          <p>body</p>
        </AnimatedModal>
      ));
      expect({ width: width(), gutter: getComputedStyle(root).scrollbarGutter }).toEqual({
        width: before - gutter,
        gutter: "stable",
      });

      unmount();
      expect({ width: width(), gutter: getComputedStyle(root).scrollbarGutter }).toEqual({
        width: before,
        gutter: "auto",
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("leaves the gutter an invite with a hero sets for itself", () => {
    const root = document.documentElement;
    root.style.scrollbarGutter = "stable";
    try {
      const { unmount } = render(() => (
        <AnimatedModal onClose={() => {}} label="Event details">
          <p>body</p>
        </AnimatedModal>
      ));
      expect(root.style.scrollbarGutter).toBe("stable");
      unmount();
      expect(root.style.scrollbarGutter).toBe("stable");
    } finally {
      root.style.scrollbarGutter = "";
    }
  });

  it("adds no gutter to a page that shows no scrollbar, so it does not narrow as the sheet opens", () => {
    const before = document.body.getBoundingClientRect().width;
    render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));
    expect({
      width: document.body.getBoundingClientRect().width,
      gutter: getComputedStyle(document.documentElement).scrollbarGutter,
    }).toEqual({ width: before, gutter: "auto" });
  });

  it("leaves the page where it was when the sheet closes", async () => {
    const tall = document.createElement("div");
    tall.style.height = "4000px";
    document.body.append(tall);
    try {
      window.scrollTo(0, 300);
      const { getByRole, unmount } = render(() => (
        <AnimatedModal onClose={() => {}} label="Event details">
          <p>body</p>
        </AnimatedModal>
      ));
      await userEvent.wheel(getByRole("dialog"), { delta: { y: 600 } });
      unmount();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      expect(window.scrollY).toBe(300);
    } finally {
      tall.remove();
      window.scrollTo(0, 0);
    }
  });
});

describe("the guest sheet's bar on a phone, at the reader's text size", () => {
  afterEach(async () => {
    cleanup();
    await setBrowserText(16);
  });

  async function openAt(width: number, text: number) {
    await page.viewport(width, 844);
    await setBrowserText(text);
    await expect.poll(() => getComputedStyle(document.documentElement).fontSize).toBe(`${text}px`);
    const { getByRole } = render(() => (
      <AnimatedModal
        onClose={() => {}}
        labelledBy="sheet-title"
        toolbar
        title={
          <h2 id="sheet-title" class="font-display text-ui-md min-[380px]:text-ui-lg wrap-anywhere">
            Catholic Ceremony
          </h2>
        }
        action={
          <button type="button" class="px-4 whitespace-nowrap">
            See details
          </button>
        }
      >
        <p style={{ height: "200rem" }}>body</p>
      </AnimatedModal>
    ));
    const title = getByRole("heading", { name: "Catholic Ceremony" });
    const words = document.createRange();
    words.selectNodeContents(title);
    const scroller = getByRole("dialog").lastElementChild as HTMLElement;
    return {
      bar: scroller.firstElementChild!,
      scroller,
      titleLines: new Set([...words.getClientRects()].map((line) => Math.round(line.top))).size,
      action: getByRole("button", { name: "See details" }).getBoundingClientRect(),
      close: getByRole("button", { name: "Close" }).getBoundingClientRect(),
    };
  }

  it("holds the title, the action and the close button on one row that sticks, at 16 px", async () => {
    const { bar, scroller, action, close } = await openAt(390, 16);
    expect(getComputedStyle(bar).position).toBe("sticky");
    expect(action.right).toBeLessThanOrEqual(close.left);
    expect(action.top).toBeLessThan(close.bottom);
    await expect
      .poll(() => parseFloat(scroller.style.getPropertyValue("--sheet-bar")))
      .toBeGreaterThanOrEqual(60);
  });

  it.each([
    { width: 390, text: 20 },
    { width: 390, text: 32 },
    { width: 320, text: 32 },
  ])(
    "keeps the title to two lines and scrolls away, at $width px wide and $text px text",
    async ({ width, text }) => {
      const { bar, scroller, titleLines, action, close } = await openAt(width, text);
      expect(titleLines).toBeLessThanOrEqual(2);
      expect(action.top, "the action is under the title's row").toBeGreaterThanOrEqual(
        close.bottom - 1,
      );
      expect(action.right).toBeLessThanOrEqual(width);
      expect(getComputedStyle(bar).position).toBe("static");
      await expect.poll(() => scroller.style.getPropertyValue("--sheet-bar")).toBe("0px");
    },
  );
});

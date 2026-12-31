import { contrastRatio, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen, waitFor, within } from "@tools/solid-testing";
import { For } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";

import DatePicker from "../../src/components/DatePicker";
import { backdrop, expectReadable, over } from "../test-support/painted";
import { settle } from "../test-support/picture-each";

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ colorScheme: "no-preference", forcedColors: "none" });
});

const SHOTS = "__screenshots__/DatePicker.browser.test.tsx";

function focusInk(): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--focus)";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  return ink;
}

async function openOnTheTwentieth() {
  render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
  await userEvent.click(screen.getByText(/20 March 2027/));
  const grid = await waitFor(() => screen.getByRole("grid"));
  const popover = grid.closest<HTMLElement>("[role='dialog']")!;
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("gridcell", { name: /\b20 March 2027/ })),
  );
  await Promise.all(popover.getAnimations({ subtree: true }).map((run) => run.finished));
  return popover;
}

async function arrowTo(name: RegExp, key: string): Promise<HTMLElement> {
  await userEvent.keyboard(key);
  const cell = await waitFor(() => {
    const found = screen.getByRole("gridcell", { name });
    expect(document.activeElement).toBe(found);
    return found;
  });
  return cell;
}

function ring(cell: HTMLElement) {
  const style = getComputedStyle(cell);
  return {
    focusVisible: cell.matches(":focus-visible"),
    outline: `${style.outlineWidth} ${style.outlineStyle}`,
    offset: style.outlineOffset,
    boxShadow: style.boxShadow,
  };
}

describe("DatePicker, a day cell with keyboard focus", () => {
  for (const scheme of ["light", "dark"] as const) {
    it(`draws the portal's focus ring, 3:1 or more on the popover, in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const popover = await openOnTheTwentieth();
      const cell = await arrowTo(/\b21 March 2027/, "{ArrowRight}");

      expect(ring(cell)).toEqual({
        focusVisible: true,
        outline: "2px solid",
        offset: "2px",
        boxShadow: "none",
      });
      const ink = getComputedStyle(cell).outlineColor;
      expect(ink).toBe(focusInk());
      const ground = backdrop(cell);
      const measured = contrastRatio(over(ink, ground), ground)!;
      expect(
        measured,
        `ring on the popover measured ${measured.toFixed(2)}:1`,
      ).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      await page.screenshot({ path: `${SHOTS}/day-focus-${scheme}.png`, element: popover });

      const paged = await arrowTo(/\b21 April 2027/, "{PageDown}");
      expect(ring(paged)).toEqual({
        focusVisible: true,
        outline: "2px solid",
        offset: "2px",
        boxShadow: "none",
      });
      expect(getComputedStyle(paged).opacity).toBe("1");
      await page.screenshot({ path: `${SHOTS}/day-focus-paged-${scheme}.png`, element: popover });
    });
  }

  for (const scheme of ["light", "dark"] as const) {
    it(`writes the chosen day at 4.5:1 on its gold in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      await openOnTheTwentieth();
      const day = screen.getByRole("gridcell", { name: /\b20 March 2027/ });
      const ground = backdrop(day);
      expect(
        contrastRatio(over(getComputedStyle(day).color, ground), ground)!,
      ).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    });
  }

  for (const scheme of ["light", "dark"] as const) {
    it(`writes the days of the months beside it, and an empty field's prompt, at 4.5:1 in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const popover = await openOnTheTwentieth();
      const measured = (el: HTMLElement) => {
        const { color, opacity } = getComputedStyle(el);
        expect(opacity).toBe("1");
        const ground = backdrop(el);
        return contrastRatio(over(color, ground), ground)!;
      };
      const beside = screen.getByRole("gridcell", { name: /\b28 February 2027/ });
      expect(measured(beside)).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
      const inMonth = screen.getByRole("gridcell", { name: /\b10 March 2027/ });
      expect(getComputedStyle(beside).color).not.toBe(getComputedStyle(inMonth).color);
      await page.screenshot({ path: `${SHOTS}/months-beside-${scheme}.png`, element: popover });
      cleanup();
      render(() => <DatePicker label="Wedding date" value={null} onChange={() => {}} />);
      expect(measured(screen.getByText("Pick a date…"))).toBeGreaterThanOrEqual(WCAG_TEXT_MIN);
    });
  }

  it("still draws the ring under a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const popover = await openOnTheTwentieth();
    const cell = await arrowTo(/\b21 March 2027/, "{ArrowRight}");

    const style = getComputedStyle(cell);
    expect(cell.matches(":focus-visible")).toBe(true);
    expect(`${style.outlineWidth} ${style.outlineStyle}`).toBe("2px solid");
    expect(style.outlineColor).not.toBe(getComputedStyle(popover).backgroundColor);
    await page.screenshot({ path: `${SHOTS}/day-focus-forced-colors.png`, element: popover });
  });
});

describe("DatePicker, the month buttons", () => {
  it("each draw their chevron in a square button", async () => {
    await openOnTheTwentieth();
    for (const name of ["Previous month", "Next month"]) {
      const button = screen.getByLabelText(name);
      const box = button.getBoundingClientRect();
      const glyph = button.querySelector("svg")!.getBoundingClientRect();
      expect([name, box.width]).toEqual([name, box.height]);
      expect([name, glyph.width > 0, glyph.width]).toEqual([name, true, glyph.height]);
    }
  });
});

describe("DatePicker, the calendar", () => {
  it("rings the set day it opens on, opened by a mouse", async () => {
    await openOnTheTwentieth();
    const day = screen.getByRole("gridcell", { name: /\b20 March 2027/ });
    expect(ring(day)).toEqual({
      focusVisible: true,
      outline: "2px solid",
      offset: "2px",
      boxShadow: "none",
    });
  });

  for (const [name, key] of [
    ["Enter", "{Enter}"],
    ["Space", " "],
  ] as const) {
    it(`rings the set day it opens on, opened with ${name} on the trigger`, async () => {
      render(() => <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />);
      screen.getByRole("button", { name: /^Wedding date/ }).focus();
      await userEvent.keyboard(key);
      const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
      await vi.waitFor(() => expect(document.activeElement).toBe(day));
      expect(ring(day)).toEqual({
        focusVisible: true,
        outline: "2px solid",
        offset: "2px",
        boxShadow: "none",
      });
    });
  }

  it("puts the focus back on its trigger on Shift+Tab from its first button, and stays open", async () => {
    render(() => (
      <div class="flex flex-col gap-4">
        <input aria-label="Venue" />
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
      </div>
    ));
    await userEvent.click(screen.getByText(/20 March 2027/));
    const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(day));

    screen.getByRole("button", { name: "Previous month" }).focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    const trigger = screen.getByRole("button", { name: /^Wedding date/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
    await new Promise(requestAnimationFrame);
    expect(screen.queryByRole("grid")).not.toBeNull();
  });

  it("closes on a press outside and leaves the focus where the press put it", async () => {
    render(() => (
      <div class="flex flex-col gap-4">
        <input aria-label="Venue" />
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
      </div>
    ));
    await userEvent.click(screen.getByText(/20 March 2027/));
    const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(day));

    const venue = screen.getByRole("textbox", { name: "Venue" });
    await userEvent.click(venue);
    await vi.waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
    await new Promise(requestAnimationFrame);
    expect(document.activeElement).toBe(venue);
  });

  it("closes on Tab from its last button and moves the focus to the next field", async () => {
    render(() => (
      <div class="flex flex-col gap-4">
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
        <input aria-label="Venue" />
      </div>
    ));
    await userEvent.click(screen.getByText(/20 March 2027/));
    const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(day));

    screen.getByRole("button", { name: "Clear date" }).focus();
    await userEvent.keyboard("{Tab}");
    await vi.waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Venue" }));
  });

  it("grows from its top left corner, under the trigger's left edge", async () => {
    render(() => (
      <div class="p-8">
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
      </div>
    ));
    const trigger = screen.getByText(/20 March 2027/).closest("button")!;
    await userEvent.click(trigger);
    const grid = await waitFor(() => screen.getByRole("grid"));
    const popover = grid.closest<HTMLElement>("[role='dialog']")!;

    expect(getComputedStyle(popover).animationName).toBe("menu-pop-in");
    expect(getComputedStyle(popover).transformOrigin).toBe("0px 0px");
    await Promise.all(popover.getAnimations().map((run) => run.finished));
    const at = popover.getBoundingClientRect();
    const from = trigger.getBoundingClientRect();
    expect(at.left).toBeCloseTo(from.left, 0);
    expect(at.top - from.bottom).toBeCloseTo(8, 0);
  });

  it("keeps lining up with the trigger's start beside the window's right edge, slid inside it", async () => {
    await page.viewport(1280, 800);
    render(() => (
      <div style={{ position: "absolute", top: "40px", right: "16px", width: "160px" }}>
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
      </div>
    ));
    const trigger = screen.getByText(/20 March 2027/).closest("button")!;
    await userEvent.click(trigger);
    const grid = await waitFor(() => screen.getByRole("grid"));
    const popover = grid.closest<HTMLElement>("[role='dialog']")!;
    await Promise.all(popover.getAnimations().map((run) => run.finished));

    expect(popover.dataset.align).toBe("start");
    expect(getComputedStyle(popover).transformOrigin).toBe("0px 0px");
    const at = popover.getBoundingClientRect();
    expect(at.right).toBeLessThanOrEqual(window.innerWidth);
    expect(at.left).toBeLessThan(trigger.getBoundingClientRect().left - 1);
    expect(at.right).toBeGreaterThan(trigger.getBoundingClientRect().right + 1);
  });

  for (const scheme of ["light", "dark"] as const) {
    it(`rings its panel after a press on a blank part of it and a key, in the ${scheme} theme`, async () => {
      await commands.emulateMedia({ colorScheme: scheme });
      const popover = await openOnTheTwentieth();
      const rest = getComputedStyle(popover).boxShadow;
      await userEvent.click(screen.getByText("March 2027"));
      expect(document.activeElement).toBe(popover);
      await userEvent.keyboard("{Shift>}{/Shift}x");
      expect(popover.matches(":focus-visible")).toBe(true);
      const shadow = getComputedStyle(popover).boxShadow;
      expect(shadow).not.toBe(rest);
      expect(shadow).toContain(`${focusInk()} 0px 0px 0px 2px`);
      await page.screenshot({ element: popover, path: `${SHOTS}/panel-ring-${scheme}.png` });
    });
  }

  it("outlines its panel under a contrast theme after a press on a blank part of it and a key", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const popover = await openOnTheTwentieth();
    await userEvent.click(screen.getByText("March 2027"));
    expect(document.activeElement).toBe(popover);
    await userEvent.keyboard("x");
    expect(popover.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(popover);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "2px",
    ]);
  });

  it("leaves in one frame with a transition running inside it", async () => {
    const popover = await openOnTheTwentieth();

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const today = screen.getByRole("button", { name: "Today" });
      today.classList.add("slow-fade");
      void getComputedStyle(today).opacity;
      today.style.opacity = "0.5";
      expect(today.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(popover.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });
});

describe("DatePicker, with no date set", () => {
  const GROUNDS = ["bg-bg", "bg-surface", "bg-surface-raised", "bg-brand-wash"];

  it.each(["light", "dark"] as const)(
    "says so in upright words at 4.5:1 on every ground, in the %s theme",
    async (scheme) => {
      await commands.emulateMedia({ colorScheme: scheme });
      render(() => (
        <div class="bg-bg">
          <For each={GROUNDS}>
            {(ground) => (
              <div class={`${ground} p-3`} data-testid={ground}>
                <DatePicker label="Due" value={null} onChange={() => {}} />
              </div>
            )}
          </For>
        </div>
      ));
      for (const ground of GROUNDS) {
        expectReadable(screen.getByTestId(ground));
        const words = within(screen.getByTestId(ground)).getByText("Pick a date…");
        const drawn = getComputedStyle(words);
        expect([drawn.opacity, drawn.fontStyle]).toEqual(["1", "normal"]);
      }
    },
  );
});

describe("DatePicker, the height of its button", () => {
  const heights = () =>
    screen.getAllByRole("button").map((button) => {
      expect(button.scrollHeight).toBeLessThanOrEqual(button.clientHeight);
      expect(button.scrollWidth).toBeLessThanOrEqual(button.clientWidth);
      return button.getBoundingClientRect().height;
    });
  const draw = (words: "long" | "short", width: string) =>
    render(() => (
      <div class="flex flex-col items-start gap-3" style={{ width }}>
        <DatePicker label="Due" words={words} value={null} onChange={() => {}} />
        <DatePicker label="Due" words={words} value="2027-09-22" onChange={() => {}} />
      </div>
    ));

  afterEach(() => {
    document.documentElement.style.fontSize = "";
  });

  it("is a form field's, empty and filled", async () => {
    await page.viewport(1280, 800);
    draw("long", "20rem");
    expect(heights()).toEqual([34, 34]);
  });

  describe.each([320, 319])("at %ipx with text at 200%%", (width) => {
    it("is a form field's, empty and with a short date", async () => {
      await page.viewport(width, 800);
      document.documentElement.style.fontSize = "32px";
      await document.fonts.ready;
      draw("short", "100%");
      expect(heights()).toEqual([68, 68]);
    });

    it("grows with a long date on two lines, and holds it whole", async () => {
      await page.viewport(width, 800);
      document.documentElement.style.fontSize = "32px";
      await document.fonts.ready;
      draw("long", "100%");
      const [empty, filled] = heights();
      expect(empty).toBe(68);
      expect(filled).toBeGreaterThan(100);
    });
  });
});

function inTheDrawer(onChange: (value: string | null) => void, onClose: () => void) {
  render(() => (
    <Modal open onClose={onClose} label="Edit event" presentation="drawer" class="max-w-md">
      <div class="h-[150vh]" />
      <DatePicker label="Start date" value="2027-03-20" onChange={onChange} />
      <div class="h-[150vh]" />
    </Modal>
  ));
}

async function openDrawer(): Promise<HTMLDialogElement> {
  const drawer = await vi.waitFor(() => {
    const open = document.querySelector<HTMLDialogElement>("dialog[open]");
    expect(open, "the open drawer").toBeTruthy();
    return open!;
  });
  await Promise.all(drawer.getAnimations().map((a) => a.finished));
  return drawer;
}

async function openCalendar(trigger: HTMLElement): Promise<HTMLElement> {
  await userEvent.click(trigger);
  const panel = await vi.waitFor(() => {
    const found = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
    expect(found, "the calendar's panel").toBeTruthy();
    return found!;
  });
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole("gridcell", { name: /\b20 March 2027/ })),
  );
  return panel;
}

describe("DatePicker, inside a drawer", () => {
  it("closes on Escape and leaves the drawer open, with the focus back on the trigger", async () => {
    const onClose = vi.fn();
    inTheDrawer(() => {}, onClose);
    const drawer = await openDrawer();
    const trigger = screen.getByRole("button", { name: /^Start date/ });

    await openCalendar(trigger);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() =>
      expect(document.querySelector('[data-slot="popover-content"]')).toBeNull(),
    );
    expect(drawer.open).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(trigger);
  });
});

describe("DatePicker, inside a drawer in a window too short for a month", () => {
  afterEach(() => page.viewport(1280, 800));

  it("scrolls inside the window, so Clear date is reached and pressed", async () => {
    await page.viewport(1024, 360);
    const changes: (string | null)[] = [];
    inTheDrawer(
      (next) => changes.push(next),
      () => {},
    );
    const drawer = await openDrawer();
    const trigger = screen.getByRole("button", { name: /^Start date/ });
    trigger.scrollIntoView({ block: "center" });
    const panel = await openCalendar(trigger);
    await settle();
    expect(panel.closest("dialog")).toBe(drawer);
    const box = panel.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(0);
    expect(box.bottom).toBeLessThanOrEqual(360);
    expect(panel.scrollHeight).toBeGreaterThan(panel.clientHeight);
    const clear = screen.getByRole("button", { name: "Clear date" });
    await userEvent.wheel(panel, { delta: { y: 600 } });
    await waitFor(() =>
      expect(clear.getBoundingClientRect().bottom).toBeLessThanOrEqual(box.bottom),
    );
    const at = clear.getBoundingClientRect();
    expect(
      clear.contains(document.elementFromPoint(at.x + at.width / 2, at.y + at.height / 2)),
    ).toBe(true);
    await userEvent.click(clear);
    expect(changes).toEqual([null]);
    expect(drawer.open).toBe(true);
  });
});

describe("DatePicker, inside a drawer without the Popover API", () => {
  let showPopover: PropertyDescriptor | undefined;

  beforeEach(() => {
    showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  });

  afterEach(() => {
    if (showPopover) Object.defineProperty(HTMLElement.prototype, "showPopover", showPopover);
  });

  it("renders the calendar inside the modal dialog that holds the trigger", async () => {
    const changes: (string | null)[] = [];
    inTheDrawer(
      (next) => changes.push(next),
      () => {},
    );
    const drawer = await openDrawer();
    const trigger = screen.getByRole("button", { name: /^Start date/ });
    trigger.scrollIntoView({ block: "center" });
    expect(drawer.scrollTop).toBeGreaterThan(0);

    const panel = await openCalendar(trigger);
    expect(panel.closest("dialog")).toBe(drawer);
    await vi.waitFor(() => expect(panel.dataset.side).toBe("bottom"));
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const below = trigger.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(Math.abs(box.top - below.bottom - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.left - below.left)).toBeLessThanOrEqual(1);
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(panel.contains(hit)).toBe(true);

    await userEvent.click(screen.getByRole("gridcell", { name: /\b25 March 2027/ }));
    expect(changes).toEqual(["2027-03-25"]);
  });
});

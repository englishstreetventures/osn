import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { commands, page, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import ColorPicker from "../../src/components/ColorPicker";
import DatePicker from "../../src/components/DatePicker";

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({
    colorScheme: "no-preference",
    forcedColors: "none",
    reducedMotion: "no-preference",
  });
});

function focusInk(): string {
  const probe = document.createElement("span");
  probe.style.color = "var(--focus)";
  document.body.append(probe);
  const ink = getComputedStyle(probe).color;
  probe.remove();
  return ink;
}

function mount(value: string | null = "#808080") {
  render(() => (
    <div class="bg-bg text-text p-4">
      <ColorPicker label="Accent" value={value} onChange={() => {}} />
    </div>
  ));
  return screen.getByLabelText("Accent colour");
}

async function focusFromKeyboard(trigger: HTMLElement) {
  await userEvent.tab();
  expect(document.activeElement).toBe(trigger);
  expect(trigger.matches(":focus-visible")).toBe(true);
  return getComputedStyle(trigger);
}

describe("ColorPicker's trigger", () => {
  it("wears the date picker's trigger look and its focus ring, drawn at once", async () => {
    const trigger = mount();
    const style = await focusFromKeyboard(trigger);
    const mine = [
      style.boxShadow,
      style.outlineStyle,
      style.height,
      style.borderTopColor,
      style.borderTopLeftRadius,
      style.transitionDuration,
    ];

    cleanup();
    render(() => (
      <div class="bg-bg text-text p-4">
        <DatePicker label="Date" value="2099-06-20" onChange={() => {}} />
      </div>
    ));
    const date = screen.getByRole("button", { name: /^Date/ });
    await userEvent.tab();
    expect(document.activeElement).toBe(date);
    const theirs = getComputedStyle(date);
    expect(mine).toEqual([
      theirs.boxShadow,
      theirs.outlineStyle,
      theirs.height,
      theirs.borderTopColor,
      theirs.borderTopLeftRadius,
      theirs.transitionDuration,
    ]);
    expect(style.boxShadow).not.toBe("none");
  });

  it("keeps a visible focus outline in a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const trigger = mount();
    const rest = getComputedStyle(trigger);
    expect(rest.outlineStyle).toBe("none");
    const focused = await focusFromKeyboard(trigger);
    expect(focused.outlineStyle).toBe("solid");
    expect(Number.parseFloat(focused.outlineWidth)).toBeGreaterThanOrEqual(2);
    expect(Number.parseFloat(focused.outlineOffset)).toBeGreaterThanOrEqual(2);
  });
});

describe("ColorPicker's panel", () => {
  it("grows from its top left corner, under the trigger's left edge", async () => {
    const trigger = mount();
    await userEvent.click(trigger);
    const panel = await screen.findByRole("dialog");

    expect(getComputedStyle(panel).animationName).toBe("menu-pop-in");
    expect(getComputedStyle(panel).transformOrigin).toBe("0px 0px");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const at = panel.getBoundingClientRect();
    const from = trigger.getBoundingClientRect();
    expect(at.left).toBeCloseTo(from.left, 0);
    expect(at.top - from.bottom).toBeCloseTo(8, 0);
  });

  it("keeps lining up with the trigger's start beside the window's right edge, slid inside it", async () => {
    await page.viewport(1280, 800);
    render(() => (
      <div class="bg-bg text-text" style={{ position: "absolute", top: "40px", right: "16px" }}>
        <ColorPicker label="Accent" value="#808080" onChange={() => {}} />
      </div>
    ));
    const trigger = screen.getByLabelText("Accent colour");
    await userEvent.click(trigger);
    const panel = await screen.findByRole("dialog");
    await Promise.all(panel.getAnimations().map((a) => a.finished));

    expect(panel.dataset.align).toBe("start");
    expect(getComputedStyle(panel).transformOrigin).toBe("0px 0px");
    const at = panel.getBoundingClientRect();
    expect(at.right).toBeLessThanOrEqual(window.innerWidth);
    expect(at.left).toBeLessThan(trigger.getBoundingClientRect().left - 1);
    expect(at.right).toBeGreaterThan(trigger.getBoundingClientRect().right + 1);
  });

  it("submits the form it sits in on Enter in the hex field", async () => {
    const submit = vi.fn((event: SubmitEvent) => event.preventDefault());
    render(() => (
      <form class="bg-bg text-text p-4" onSubmit={submit}>
        <ColorPicker label="Accent" value="#808080" onChange={() => {}} />
        <button type="submit">Save</button>
      </form>
    ));
    await userEvent.click(screen.getByLabelText("Accent colour"));
    await screen.findByRole("dialog");
    const hex = screen.getByLabelText("Hex");
    hex.focus();
    await userEvent.keyboard("{Enter}");
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it("moves focus to its first control as it opens", async () => {
    await userEvent.click(mount());
    await screen.findByRole("dialog");
    await expect
      .poll(() => document.activeElement)
      .toBe(screen.getByLabelText("Accent saturation and brightness"));
  });

  it("outlines its panel under a contrast theme after a press on a blank part of it and a key", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const trigger = mount();
    await userEvent.click(trigger);
    const panel = await screen.findByRole("dialog");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    await userEvent.click(panel, { position: { x: 4, y: 4 } });
    expect(document.activeElement).toBe(panel);
    await userEvent.keyboard("x");
    expect(panel.matches(":focus-visible")).toBe(true);
    const style = getComputedStyle(panel);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "2px",
    ]);
  });

  it.each(["light", "dark"] as const)(
    "rings its panel only while the panel itself holds keyboard focus, %s",
    async (scheme) => {
      await commands.emulateMedia({ colorScheme: scheme });
      const trigger = mount();
      await userEvent.click(trigger);
      const panel = await screen.findByRole("dialog");
      await Promise.all(panel.getAnimations().map((a) => a.finished));
      const thumb = screen.getByLabelText("Accent saturation and brightness");
      await expect.poll(() => document.activeElement).toBe(thumb);
      const ringShadow = `${focusInk()} 0px 0px 0px 2px`;
      const rest = getComputedStyle(panel).boxShadow;
      expect(rest).not.toContain(ringShadow);

      await userEvent.keyboard("{Tab}");
      expect(panel.contains(document.activeElement)).toBe(true);
      expect(getComputedStyle(panel).boxShadow).toBe(rest);

      await userEvent.click(panel, { position: { x: 4, y: 4 } });
      expect(document.activeElement).toBe(panel);
      expect(getComputedStyle(panel).boxShadow).toBe(rest);

      await userEvent.keyboard("x");
      expect(panel.matches(":focus-visible")).toBe(true);
      expect(getComputedStyle(panel).boxShadow).toContain(ringShadow);
    },
  );

  it("leaves in one frame with a transition running inside it", async () => {
    const trigger = mount();
    await userEvent.click(trigger);
    const panel = await screen.findByRole("dialog");
    expect(panel.hasAttribute("data-open")).toBe(true);
    await Promise.all(panel.getAnimations().map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const hex = screen.getByLabelText("Hex");
      hex.classList.add("slow-fade");
      hex.style.opacity = "0.5";
      expect(hex.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(panel.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });
});

describe("ColorPicker's panel without the Popover API", () => {
  let showPopover: PropertyDescriptor | undefined;

  beforeEach(() => {
    showPopover = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "showPopover");
    Reflect.deleteProperty(HTMLElement.prototype, "showPopover");
  });

  afterEach(() => {
    if (showPopover) Object.defineProperty(HTMLElement.prototype, "showPopover", showPopover);
  });

  async function openPanel() {
    await userEvent.click(screen.getByLabelText("Accent colour"));
    return vi.waitFor(() => {
      const panel = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
      expect(panel, "the picker's panel").toBeTruthy();
      return panel!;
    });
  }

  it("renders inside a scrolled drawer, beside its trigger, and takes a press there", async () => {
    const changes: (string | null)[] = [];
    render(() => (
      <Modal open onClose={() => {}} label="Edit event" presentation="drawer" class="max-w-md">
        <div class="h-[150vh]" />
        <ColorPicker label="Accent" value="#808080" onChange={(next) => changes.push(next)} />
        <div class="h-[150vh]" />
      </Modal>
    ));
    const drawer = await vi.waitFor(() => {
      const open = document.querySelector<HTMLDialogElement>("dialog[open]");
      expect(open, "the open drawer").toBeTruthy();
      return open!;
    });
    await Promise.all(drawer.getAnimations().map((a) => a.finished));
    const trigger = screen.getByLabelText("Accent colour");
    trigger.scrollIntoView({ block: "center" });
    expect(drawer.scrollTop).toBeGreaterThan(0);

    const panel = await openPanel();
    expect(panel.closest("dialog")).toBe(drawer);
    await vi.waitFor(() => expect(panel.dataset.side).toBe("bottom"));
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const below = trigger.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(Math.abs(box.top - below.bottom - 8)).toBeLessThanOrEqual(1);
    expect(Math.abs(box.left - below.left)).toBeLessThanOrEqual(1);
    const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    expect(panel.contains(hit)).toBe(true);

    const area = panel.querySelector<HTMLElement>('[data-slot="color-picker-area"]')!;
    await userEvent.click(area, { position: { x: 2, y: 2 } });
    expect(changes.at(-1)).toMatch(/^#[0-9A-F]{6}$/);
    expect(changes.at(-1)).not.toBe("#808080");
  });

  it("leaves the panel where UI SDK puts it when no dialog holds the trigger", async () => {
    let holder!: HTMLDivElement;
    render(() => (
      <div ref={holder} class="bg-bg text-text p-4">
        <ColorPicker label="Accent" value="#808080" onChange={() => {}} />
      </div>
    ));

    const panel = await openPanel();
    expect(document.body.contains(panel)).toBe(true);
    expect(holder.contains(panel)).toBe(false);
    expect(panel.closest("dialog")).toBeNull();
  });
});

describe("ColorPicker's hue track", () => {
  it("paints every hue at full saturation whatever the colour held", async () => {
    const trigger = mount("#808080");
    await userEvent.click(trigger);
    await screen.findByRole("dialog");
    const track = document.querySelector<HTMLElement>('[data-slot="color-picker-slider"]')!;
    expect(track).toBeTruthy();
    const image = getComputedStyle(track).backgroundImage;
    const stops = [...image.matchAll(/rgb\((\d+), (\d+), (\d+)\)/g)].map((m) =>
      m.slice(1).map(Number),
    );
    expect(stops).toEqual([
      [255, 0, 0],
      [255, 255, 0],
      [0, 255, 0],
      [0, 255, 255],
      [0, 0, 255],
      [255, 0, 255],
      [255, 0, 0],
    ]);
  });
});

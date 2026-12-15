import { render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { Dialog, DialogContent, DialogTitle } from "../src/ui/dialog";
import { InfoPopover } from "../src/ui/info-popover";
import { emulateMedia, frames, wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const panel = () => document.querySelector<HTMLElement>('[data-slot="popover-content"]');

afterEach(async () => {
  await page.viewport(1280, 800);
});

async function open(label = "More info"): Promise<HTMLElement> {
  await userEvent.click(screen.getByRole("button", { name: label }));
  const found = await vi.waitFor(() => {
    const el = panel();
    if (!el) throw new Error("no panel");
    return el;
  });
  await Promise.all(found.getAnimations().map((a) => a.finished.catch(() => undefined)));
  await frames();
  return found;
}

function toTop(p: { x: number; y: number }) {
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame) return p;
  const scale = frame.width / innerWidth;
  return { x: frame.left + p.x * scale, y: frame.top + p.y * scale };
}

async function mouseDrag(from: { x: number; y: number }, dy: number) {
  const a = toTop(from);
  const b = toTop({ x: from.x, y: from.y + dy });
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...a,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  for (let i = 1; i <= 10; i++) {
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: a.x,
      y: a.y + ((b.y - a.y) * i) / 10,
      button: "left",
      buttons: 1,
    });
  }
  await wait(150);
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...b,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

describe("InfoPopover", () => {
  it("opens above its glyph when side is top", async () => {
    render(() => (
      <div style={{ "padding-top": "300px" }}>
        <InfoPopover label="About the field" side="top" body="What the field is for." />
      </div>
    ));
    const el = await open("About the field");
    expect(el.dataset.side).toBe("top");
    const glyph = screen.getByRole("button", { name: "About the field" }).getBoundingClientRect();
    expect(el.getBoundingClientRect().bottom).toBeCloseTo(glyph.top, 0);
  });

  it("rings its glyph for the keyboard, not for a mouse press", async () => {
    render(() => (
      <>
        <InfoPopover body="What the field is for." />
        <input aria-label="Before" />
      </>
    ));
    const glyph = screen.getByRole("button", { name: "More info" });
    const ring = () => /0px 0px 0px 2px/.test(getComputedStyle(glyph).boxShadow);
    await open();
    expect(document.activeElement).toBe(glyph);
    expect(ring()).toBe(false);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(panel()).toBeNull());
    screen.getByLabelText("Before").focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(glyph);
    expect(ring()).toBe(true);
  });

  it("draws a solid outline on its glyph for the keyboard in a contrast theme", async () => {
    await emulateMedia({ forcedColors: "active" });
    try {
      render(() => (
        <>
          <InfoPopover body="What the field is for." />
          <input aria-label="Before" />
        </>
      ));
      const glyph = screen.getByRole("button", { name: "More info" });
      screen.getByLabelText("Before").focus();
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement).toBe(glyph);
      const style = getComputedStyle(glyph);
      expect(style.outlineStyle).toBe("solid");
      expect(Number.parseFloat(style.outlineWidth)).toBeGreaterThanOrEqual(2);
    } finally {
      await emulateMedia({ forcedColors: "none" });
    }
  });

  it("does not drag a Kobalte sheet it was opened from", async () => {
    await page.viewport(390, 844);
    const [isOpen, setOpen] = createSignal(true);
    render(() => (
      <Dialog open={isOpen()} onOpenChange={setOpen}>
        <DialogContent presentation="sheet">
          <DialogTitle>Create your account</DialogTitle>
          <div style={{ height: "200px" }} />
          <InfoPopover body="A sentence about the address, long enough to give the panel some height to press on." />
        </DialogContent>
      </Dialog>
    ));
    const sheet = await vi.waitFor(() =>
      screen.getByRole("dialog", { name: "Create your account" }),
    );
    await Promise.all(sheet.getAnimations().map((a) => a.finished.catch(() => undefined)));
    const before = sheet.getBoundingClientRect().top;
    const el = await open();
    expect(sheet.contains(el)).toBe(false);
    const box = el.getBoundingClientRect();
    let moved = 0;
    const watch = () => (moved = Math.max(moved, sheet.getBoundingClientRect().top - before));
    const timer = setInterval(watch, 10);
    await mouseDrag({ x: box.left + box.width / 2, y: box.top + box.height / 2 }, 200);
    clearInterval(timer);
    watch();
    await wait(300);
    expect(moved).toBeLessThan(1);
    expect(isOpen()).toBe(true);
  });
});

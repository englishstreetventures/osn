import { Modal } from "@shared/ui/ui/modal";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";
import { cdp } from "vitest/browser";

import "../../src/styles/global.css";

function primaryPointer() {
  return (["fine", "coarse", "none"] as const).find((p) => matchMedia(`(pointer: ${p})`).matches);
}

async function openingMs() {
  render(() => (
    <Modal open onClose={() => {}} label="Paced">
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Paced" });
  await new Promise(requestAnimationFrame);
  const ms = Math.max(
    ...dialog.getAnimations().map((a) => Number(a.effect!.getComputedTiming().duration)),
  );
  cleanup();
  return ms;
}

async function closingMs() {
  const [open, setOpen] = createSignal(true);
  render(() => (
    <Modal open={open()} onClose={() => setOpen(false)} label="Closing">
      <p>Inside</p>
    </Modal>
  ));
  const dialog = await screen.findByRole("dialog", { name: "Closing" });
  const running = () => dialog.getAnimations({ subtree: true });
  await Promise.all(running().map((a) => a.finished));
  setOpen(false);
  flush();
  const ms = Math.max(...running().map((a) => Number(a.effect!.getComputedTiming().duration)));
  await Promise.all(running().map((a) => a.finished));
  cleanup();
  return ms;
}

afterEach(() => cleanup());

describe("a dialog's pace follows the input", () => {
  it("opens in 200ms and closes in 150ms with a mouse", async () => {
    expect(primaryPointer()).toBe("fine");
    expect(await openingMs()).toBe(200);
    expect(await closingMs()).toBe(150);
  });

  it("opens on Modal's own defaults on touch, and closes in the same 150ms as a mouse", async () => {
    await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
    try {
      expect(primaryPointer()).toBe("coarse");
      expect(await openingMs()).toBe(350);
      expect(await closingMs()).toBe(150);
    } finally {
      await cdp().send("Emulation.setTouchEmulationEnabled", { enabled: false });
    }
  });
});

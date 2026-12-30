import { Modal } from "@shared/ui/ui/modal";
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import "../../src/styles/global.css";

afterEach(() => cleanup());

function easing(token: string): string {
  const probe = document.createElement("div");
  probe.style.animationTimingFunction = `var(${token})`;
  document.body.append(probe);
  const computed = getComputedStyle(probe).animationTimingFunction;
  probe.remove();
  return computed;
}

function curves() {
  const arriving = easing("--ease-out");
  const exit = easing("--ui-ease-exit");
  expect(arriving).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
  expect(exit).not.toBe(arriving);
  return { arriving, exit };
}

describe("a popover", () => {
  it("arrives on --ease-out and leaves on --ui-ease-exit", async () => {
    const { arriving, exit } = curves();
    const root = document.documentElement.style;
    // WARNING: UI SDK drops the panel on a timer 50ms after its exit should end, so at 80ms one slow frame loses the event.
    root.setProperty("--ui-dur-exit", "5s");
    const started: { name: string; easing: string }[] = [];
    const listen = (event: AnimationEvent) => {
      const target = event.target as HTMLElement;
      if (target.getAttribute("role") !== "dialog") return;
      started.push({
        name: event.animationName,
        easing: getComputedStyle(target).animationTimingFunction,
      });
      if (event.animationName === "ui-exit") {
        for (const animation of target.getAnimations()) animation.finish();
      }
    };
    document.addEventListener("animationstart", listen, true);
    try {
      render(() => (
        <Popover>
          <PopoverTrigger>Diet</PopoverTrigger>
          <PopoverContent>Vegetarian</PopoverContent>
        </Popover>
      ));
      await userEvent.click(await screen.findByRole("button", { name: "Diet" }));
      const panel = await screen.findByRole("dialog");
      await Promise.all(panel.getAnimations().map((a) => a.finished));
      await userEvent.keyboard("{Escape}");
      await vi.waitFor(() => expect(panel.isConnected).toBe(false));
    } finally {
      document.removeEventListener("animationstart", listen, true);
      root.removeProperty("--ui-dur-exit");
    }
    expect(started).toEqual([
      { name: "ui-enter", easing: arriving },
      { name: "ui-exit", easing: exit },
    ]);
  });
});

describe("a modal", () => {
  it("rises on --ease-out and leaves on ease-in", async () => {
    const { arriving } = curves();
    const root = document.documentElement.style;
    root.setProperty("--motion-scale", "10");
    try {
      const [open, setOpen] = createSignal(true);
      render(() => (
        <Modal open={open()} onClose={() => setOpen(false)} label="Remove guest">
          <p>Inside</p>
        </Modal>
      ));
      const dialog = await screen.findByRole("dialog", { name: "Remove guest" });
      await new Promise(requestAnimationFrame);
      const running = () =>
        dialog
          .getAnimations()
          .map((a) => ({
            property: (a as CSSTransition).transitionProperty,
            easing: a.effect!.getTiming().easing,
          }))
          .toSorted((a, b) => a.property.localeCompare(b.property));
      expect(running()).toEqual([
        { property: "opacity", easing: arriving },
        { property: "transform", easing: arriving },
      ]);
      for (const transition of dialog.getAnimations()) transition.finish();
      setOpen(false);
      flush();
      expect(running()).toEqual([
        { property: "opacity", easing: "ease-in" },
        { property: "transform", easing: "ease-in" },
      ]);
      for (const transition of dialog.getAnimations()) transition.finish();
    } finally {
      root.removeProperty("--motion-scale");
    }
  });
});

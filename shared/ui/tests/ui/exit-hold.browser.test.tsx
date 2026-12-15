import { render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "../../src/ui/dropdown-menu";

import "../test-support/tailwind.css";

const frames = async (count: number) => {
  for (let i = 0; i < count; i++) {
    // oxlint-disable-next-line no-await-in-loop -- each frame waits on the one before
    await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
  }
};

const extras: Animation[] = [];

afterEach(() => {
  vi.useRealTimers();
  for (const animation of extras.splice(0)) animation.cancel();
});

async function openWith(options: KeyframeAnimationOptions) {
  render(() => (
    <DropdownMenu>
      <DropdownMenuTrigger>Open the panel</DropdownMenuTrigger>
      <DropdownMenuContent data-testid="panel">
        <DropdownMenuItem>Inside the panel</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ));
  await userEvent.click(screen.getByRole("button", { name: "Open the panel" }));
  const panel = await vi.waitFor(() => screen.getByTestId("panel"));
  await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished));
  const extra = panel.animate([{ outlineColor: "red" }, { outlineColor: "blue" }], options);
  extras.push(extra);
  return { panel, extra };
}

async function closeAndLetTheExitPlay(panel: HTMLElement, extra: Animation) {
  await userEvent.keyboard("{Escape}");
  await frames(2);
  const exits = panel.getAnimations().filter((animation) => animation !== extra);
  await Promise.allSettled(exits.map((animation) => animation.finished));
  await frames(4);
}

async function advance(ms: number) {
  vi.advanceTimersByTime(ms);
  await frames(1);
  vi.advanceTimersByTime(0);
  await frames(2);
}

describe("an overlay's exit hold", () => {
  it("does not wait on an animation that never ends", async () => {
    const { panel } = await openWith({ duration: 1_000, iterations: Infinity });

    await userEvent.keyboard("{Escape}");

    await vi.waitFor(() => expect(panel.isConnected).toBe(false), { timeout: 2_000 });
  });

  it("does not wait on a paused animation", async () => {
    const { panel, extra } = await openWith({ duration: 60_000 });
    extra.pause();

    await userEvent.keyboard("{Escape}");

    await vi.waitFor(() => expect(panel.isConnected).toBe(false), { timeout: 2_000 });
  });

  it("lets a part go 10 seconds after the close when its animation is still running", async () => {
    const { panel, extra } = await openWith({ duration: 3_600_000 });
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });

    await closeAndLetTheExitPlay(panel, extra);
    expect(panel.isConnected).toBe(true);

    await advance(9_999);
    expect(panel.isConnected).toBe(true);

    await advance(1);
    expect(panel.isConnected).toBe(false);
  });
});

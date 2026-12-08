/**
 * `Reveal`'s opening, in Chromium: the half `reveal.test.tsx` leaves to this
 * tier. The wrapper's `grid-template-rows` moves `0fr → 1fr` and its opacity
 * `0 → 1` over a transition, so a frame after it opens the box is still short
 * and faint, and it ends at the content's height and its 4px of ring room.
 */

import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import Reveal from "../src/reveal";

import "./test-support/tailwind.css";

afterEach(cleanup);

const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));

describe("Reveal, opening", () => {
  it("grows to the content's height over its transition, not at once", async () => {
    const [open, setOpen] = createSignal(false);
    // A slowed clock, so the frames read here land early in the opening.
    const { container } = render(() => (
      <div style={{ "--dur-base": "1600ms" }}>
        <Reveal when={open()}>
          <div data-testid="content" style={{ height: "120px" }} />
        </Reveal>
      </div>
    ));
    const box = container.firstElementChild!.firstElementChild as HTMLElement;
    // Read shut first, which lays it out, so the opening has a start to run from.
    expect(box.getBoundingClientRect().height).toBeLessThan(60);
    setOpen(true);
    flush();
    await frame();
    await frame();
    expect(screen.getByTestId("content")).toBeTruthy();
    expect(box.getBoundingClientRect().height).toBeLessThan(60);
    expect(Number(getComputedStyle(box).opacity)).toBeLessThan(1);

    await vi.waitFor(() => expect(box.getBoundingClientRect().height).toBeCloseTo(128, 0), {
      timeout: 3000,
    });
  });
});

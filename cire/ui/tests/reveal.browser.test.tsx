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
    const { container } = render(() => (
      <div style={{ "--dur-base": "1600ms" }}>
        <Reveal when={open()}>
          <div data-testid="content" style={{ height: "120px" }} />
        </Reveal>
      </div>
    ));
    const box = container.firstElementChild!.firstElementChild as HTMLElement;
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

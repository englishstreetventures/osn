import Button from "@cire/ui/button";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

const GRIP_CLASS = "cursor-grab touch-none active:cursor-grabbing";

const MINIMUM_TARGET = 24;

describe("events drag grip — painted", () => {
  afterEach(() => cleanup());

  it("meets the 24px minimum target in both axes", () => {
    const result = render(() => (
      <div class="flex items-center">
        <Button variant="bare" size="icon" class={GRIP_CLASS} aria-label="Move event">
          ⠿
        </Button>
      </div>
    ));

    const grip = result.container.querySelector("button") as HTMLButtonElement;
    const box = grip.getBoundingClientRect();

    expect(box.width).toBeGreaterThanOrEqual(MINIMUM_TARGET);
    expect(box.height).toBeGreaterThanOrEqual(MINIMUM_TARGET);
  });

  it("is squeezed by neither a narrow row nor a greedy sibling", () => {
    const result = render(() => (
      <div class="flex w-24 items-center">
        <Button variant="bare" size="icon" class={GRIP_CLASS} aria-label="Move event">
          ⠿
        </Button>
        <span class="grow">An event title long enough to want every pixel in the row</span>
      </div>
    ));

    const grip = result.container.querySelector("button") as HTMLButtonElement;
    const box = grip.getBoundingClientRect();

    expect(box.width).toBeGreaterThanOrEqual(MINIMUM_TARGET);
    expect(box.height).toBeGreaterThanOrEqual(MINIMUM_TARGET);
  });
});

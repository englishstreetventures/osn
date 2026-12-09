import { Switch } from "@shared/ui/ui/switch";
import { cleanup, render } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import "../../src/styles/global.css";

afterEach(() => cleanup());

function timing(value: string): string {
  const probe = document.createElement("div");
  probe.style.transitionTimingFunction = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).transitionTimingFunction;
  probe.remove();
  return computed;
}

describe("a transition that names no easing", () => {
  it("runs --ease-out, not Tailwind's own curve", () => {
    const { container } = render(() => (
      <div>
        <button type="button" class="transition-ui-colors">
          Go
        </button>
        <Switch checked={false} label="Remind guests" />
      </div>
    ));
    const easeOut = timing("var(--ease-out)");
    expect(easeOut).toBe("cubic-bezier(0.23, 1, 0.32, 1)");
    const button = container.querySelector("button")!;
    const thumb = container.querySelector("[aria-hidden] > span")!;
    expect([button, thumb].map((el) => getComputedStyle(el).transitionTimingFunction)).toEqual([
      easeOut,
      easeOut,
    ]);
  });
});

describe("transition-ui-colors", () => {
  it("transitions exactly the four colour properties over the --dur-fast duration", () => {
    const { container } = render(() => (
      <button type="button" class="transition-ui-colors duration-(--dur-fast)">
        Go
      </button>
    ));
    const button = container.querySelector("button")!;
    const style = getComputedStyle(button);

    expect(style.transitionProperty.split(",").map((p) => p.trim())).toEqual([
      "color",
      "background-color",
      "border-color",
      "text-decoration-color",
    ]);

    const probe = document.createElement("div");
    probe.style.transitionDuration = "var(--dur-fast)";
    document.body.append(probe);
    const fast = getComputedStyle(probe).transitionDuration;
    probe.remove();

    expect(fast).not.toBe("0s");
    expect(style.transitionDuration).toBe(fast);
  });
});

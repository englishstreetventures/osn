import { render, screen } from "@solidjs/testing-library";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { Button } from "../src/ui/button";

import "./test-support/tailwind.css";

function settle() {
  for (const animation of document.getAnimations()) animation.finish();
}

function resolve(value: string): string {
  const probe = document.createElement("div");
  probe.style.color = value;
  document.body.append(probe);
  const computed = getComputedStyle(probe).color;
  probe.remove();
  return computed;
}

describe("ghostDanger, hovered", () => {
  it.each(["default", "sm", "icon"] as const)(
    "size %s paints red ink and no fill",
    async (size) => {
      render(() => (
        <Button variant="ghostDanger" size={size} aria-label="Remove">
          Remove
        </Button>
      ));
      const button = screen.getByRole("button", { name: "Remove" });
      const rest = getComputedStyle(button).color;
      expect(rest).toBe(resolve("var(--ui-ink-secondary)"));

      await userEvent.hover(button);
      settle();
      expect(button.matches(":hover")).toBe(true);
      const style = getComputedStyle(button);
      expect(style.color).toBe(resolve("var(--ui-danger)"));
      expect(style.backgroundColor).toBe("rgba(0, 0, 0, 0)");
    },
  );
});

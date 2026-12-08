import { render, screen } from "@solidjs/testing-library";
import { createSignal } from "solid-js";
import { describe, expect, it } from "vitest";
import { userEvent } from "vitest/browser";

import { Modal } from "../src/ui/modal";
import { Popover, PopoverContent, PopoverTrigger } from "../src/ui/popover";

import "./test-support/tailwind.css";

function mount(props: { frame?: boolean } = {}) {
  const [open, setOpen] = createSignal(true);
  const result = render(() => (
    <Modal open={open()} onClose={() => setOpen(false)} label="Test dialog" frame={props.frame}>
      <Popover>
        <PopoverTrigger>Open the panel</PopoverTrigger>
        <PopoverContent>
          <button type="button" data-testid="panel-action">
            Inside the panel
          </button>
        </PopoverContent>
      </Popover>
    </Modal>
  ));
  const dialog = result.container.querySelector("dialog");
  if (!dialog) throw new Error("no dialog rendered");
  return { ...result, setOpen, dialog };
}

async function openPanel() {
  await userEvent.click(screen.getByRole("button", { name: "Open the panel" }));
  await settle();
}

async function settle() {
  await new Promise((resolve) => setTimeout(resolve, 250));
}

describe("Popover inside Modal", () => {
  it("puts the panel where a click on it actually lands", async () => {
    mount();
    await openPanel();

    const action = screen.getByTestId("panel-action");
    const rect = action.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);
    expect(rect.height).toBeGreaterThan(0);

    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(action.contains(hit) || action === hit).toBe(true);
  });

  it("keeps the panel reachable by a screen reader", async () => {
    mount();
    await openPanel();

    for (
      let node = screen.getByTestId("panel-action").parentElement;
      node && node !== document.body;
      node = node.parentElement
    ) {
      expect(node.getAttribute("aria-hidden")).not.toBe("true");
    }
  });

  it("is still clipped inside a `frame` modal", async () => {
    mount({ frame: true });
    await openPanel();

    const action = screen.getByTestId("panel-action");
    const rect = action.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(action.contains(hit) || action === hit).toBe(false);
  });

  it("still closes when the trigger is pressed again", async () => {
    mount();
    await openPanel();
    expect(screen.queryByTestId("panel-action")).toBeTruthy();

    await userEvent.click(screen.getByRole("button", { name: "Open the panel" }));
    await settle();
    expect(screen.queryByTestId("panel-action")).toBeNull();
  });
});

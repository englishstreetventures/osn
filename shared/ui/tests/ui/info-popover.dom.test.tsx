import { render, cleanup, fireEvent, screen, waitFor } from "@solidjs/testing-library";
import { afterEach, describe, expect, it, vi } from "vitest";

import { Dialog, DialogContent } from "../../src/ui/dialog";
import { InfoPopover } from "../../src/ui/info-popover";

async function flushAriaHiding() {
  for (let i = 0; i < 3; i++) await new Promise((resolve) => setTimeout(resolve, 0));
}

function ariaHiddenAncestors(node: HTMLElement): string[] {
  const hidden: string[] = [];
  for (let el: HTMLElement | null = node; el && el !== document.body; el = el.parentElement) {
    if (el.getAttribute("aria-hidden") === "true") hidden.push(el.tagName);
  }
  return hidden;
}

describe("InfoPopover", () => {
  afterEach(() => cleanup());

  it("uses custom label for aria-label when provided", () => {
    render(() => <InfoPopover label="About visibility" body="Help" />);
    expect(screen.getByLabelText("About visibility")).toBeTruthy();
  });

  it("hides body text when trigger is clicked again (toggle)", async () => {
    render(() => <InfoPopover body="Toggle me" />);
    const trigger = screen.getByLabelText("More info");

    fireEvent.click(trigger);
    expect(await screen.findByText("Toggle me")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    fireEvent.click(trigger);

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    const panel = screen.getByText("Toggle me");
    expect(panel.hasAttribute("data-expanded")).toBe(false);
    expect(panel.hasAttribute("data-closed")).toBe(true);
  });

  it("dismisses on Escape key", async () => {
    render(() => <InfoPopover body="Press Escape" />);
    const trigger = screen.getByLabelText("More info");

    fireEvent.click(trigger);
    expect(await screen.findByText("Press Escape")).toBeTruthy();
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    fireEvent.keyDown(document, { key: "Escape" });

    await waitFor(() => expect(trigger.getAttribute("aria-expanded")).toBe("false"));
    const panel = screen.getByText("Press Escape");
    expect(panel.hasAttribute("data-expanded")).toBe(false);
    expect(panel.hasAttribute("data-closed")).toBe(true);
  });

  it("is reachable by keyboard: enabled and left in the natural tab order", () => {
    render(() => <InfoPopover body="Help" />);
    const trigger = screen.getByLabelText("More info") as HTMLButtonElement;
    expect(trigger.disabled).toBe(false);
    expect(trigger.getAttribute("tabindex")).toBeNull();
  });

  it("stays in the accessibility tree when opened inside a modal dialog", async () => {
    render(() => (
      <Dialog open>
        <DialogContent>
          <InfoPopover body="Readable inside a dialog" />
        </DialogContent>
      </Dialog>
    ));

    fireEvent.click(screen.getByLabelText("More info"));
    const panel = await screen.findByText("Readable inside a dialog");
    await flushAriaHiding();

    expect(ariaHiddenAncestors(panel)).toEqual([]);
  });

  it("does not submit the form it sits inside", async () => {
    const onSubmit = vi.fn((e: Event) => e.preventDefault());
    render(() => (
      <form onSubmit={onSubmit}>
        <InfoPopover body="Help inside a form" />
        <button type="submit">Save</button>
      </form>
    ));

    fireEvent.click(screen.getByLabelText("More info"));
    expect(await screen.findByText("Help inside a form")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText("Save"));
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });
});

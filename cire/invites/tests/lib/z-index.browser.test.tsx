import { cleanup, render } from "@solidjs/testing-library";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it } from "vitest";

import { AnimatedModal } from "../../src/components/AnimatedModal";

import "../../src/styles/global.css";
import { Z_CLASS, Z_LAYER } from "../../src/lib/z-index";

function Popover() {
  return (
    <div
      data-testid="popover"
      ref={(el) => {
        if (typeof el.showPopover !== "function") return;
        el.setAttribute("popover", "manual");
        queueMicrotask(() => {
          if (el.isConnected) el.showPopover();
        });
      }}
      class={`fixed ${Z_CLASS.MODAL_POPOVER} bg-surface-raised inset-auto m-0`}
      style={{ top: "100px", left: "100px", width: "200px", height: "80px" }}
    >
      Add to calendar
    </div>
  );
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("stacking order, as painted", () => {
  afterEach(cleanup);

  it("emits real CSS for every layer class — not just a matching string constant", () => {
    const { container } = render(() => (
      <>
        {Object.entries(Z_CLASS).map(([layer, cls]) => (
          <div data-layer={layer} class={`fixed ${cls}`} />
        ))}
      </>
    ));

    for (const [layer, expected] of Object.entries(Z_LAYER)) {
      const el = container.querySelector(`[data-layer="${layer}"]`) as HTMLElement;
      const painted = getComputedStyle(el).zIndex;
      expect(
        painted,
        `${layer} (${Z_CLASS[layer as keyof typeof Z_CLASS]}) emitted no z-index`,
      ).toBe(String(expected));
    }
  });

  it("paints a modal-launched popover ABOVE the modal it opens from (#203)", async () => {
    const [menuOpen, setMenuOpen] = createSignal(false);
    const { getByTestId } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p style={{ height: "400px" }}>Details</p>
        <Show when={menuOpen()}>
          <Popover />
        </Show>
      </AnimatedModal>
    ));

    setMenuOpen(true);
    await tick();

    const popover = getByTestId("popover");
    expect(popover.matches(":popover-open")).toBe(true);
    const rect = popover.getBoundingClientRect();
    expect(rect.width).toBeGreaterThan(0);

    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(hit).not.toBeNull();
    expect(popover.contains(hit)).toBe(true);
  });

  it("stays reachable inside the sheet, which the page around it is not", async () => {
    const { getByTestId } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p style={{ height: "400px" }}>Details</p>
        <Popover />
      </AnimatedModal>
    ));

    const popover = getByTestId("popover");
    await tick();

    const dialog = document.querySelector("dialog")!;
    expect(dialog.contains(popover), "the menu is outside the sheet, and therefore inert").toBe(
      true,
    );
    expect(popover.matches(":popover-open")).toBe(true);

    const rect = popover.getBoundingClientRect();
    const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
    expect(popover.contains(hit)).toBe(true);
  });

  it("paints the modal above ordinary page content", () => {
    const { getByTestId } = render(() => (
      <>
        <div
          data-testid="page"
          class={Z_CLASS.EVENT_CARD}
          style={{
            position: "fixed",
            top: "100px",
            left: "100px",
            width: "300px",
            height: "200px",
          }}
        >
          Event card
        </div>
        <AnimatedModal onClose={() => {}} label="Event details">
          <p>Details</p>
        </AnimatedModal>
      </>
    ));

    const card = getByTestId("page");
    const r = card.getBoundingClientRect();
    const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
    expect(card.contains(hit)).toBe(false);
  });
});

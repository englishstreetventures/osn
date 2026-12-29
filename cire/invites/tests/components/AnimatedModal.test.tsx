import { render, cleanup, fireEvent, waitFor } from "@tools/solid-testing";
import { describe, it, expect, vi, afterEach } from "vitest";

import { AnimatedModal } from "../../src/components/AnimatedModal";
import { browserCloses } from "../test-support/browser-close";

function scrollerOf(panel: HTMLElement): HTMLElement {
  return panel.lastElementChild as HTMLElement;
}

describe("AnimatedModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    document.documentElement.style.overflow = "";
    document.documentElement.style.scrollbarGutter = "";
  });

  it("names the dialog via labelledBy → the referenced title element", () => {
    const { getByRole, getByText } = render(() => (
      <AnimatedModal onClose={() => {}} labelledBy="modal-title">
        <h2 id="modal-title">Mehndi</h2>
      </AnimatedModal>
    ));

    const dialog = getByRole("dialog");
    expect(dialog.getAttribute("aria-labelledby")).toBe("modal-title");
    expect(getByText("Mehndi").id).toBe("modal-title");
    expect(getByRole("dialog", { name: "Mehndi" })).toBe(dialog);
  });

  it("applies allow-listed themeVars to the dialog panel and drops stray keys", () => {
    const { getByRole } = render(() => (
      <AnimatedModal
        onClose={() => {}}
        label="Event details"
        themeVars={{
          "--invite-section-bg": "var(--color-surface-raised)",
          "--color-gold": "oklch(74.99% 0.0854 82.08)",
          "background-image": "url(https://evil.example/x)",
        }}
      >
        <p>body</p>
      </AnimatedModal>
    ));

    const dialog = getByRole("dialog");
    expect(dialog.style.getPropertyValue("--invite-section-bg")).toBe(
      "var(--color-surface-raised)",
    );
    expect(dialog.style.getPropertyValue("--color-gold")).toBe("oklch(74.99% 0.0854 82.08)");
    expect(dialog.style.getPropertyValue("background-image")).toBe("");
  });

  it("falls back to an aria-label when no labelledBy is supplied", () => {
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    const dialog = getByRole("dialog");
    expect(dialog.getAttribute("aria-label")).toBe("Event details");
    expect(dialog.getAttribute("aria-labelledby")).toBeNull();
  });

  it("asks the platform to focus the scroll container, not the close button", () => {
    const { getByRole, getByLabelText } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    const scroller = scrollerOf(getByRole("dialog"));
    expect(scroller.hasAttribute("autofocus")).toBe(true);
    expect(getByLabelText("Close").hasAttribute("autofocus")).toBe(false);
  });

  it("tells its caller about a close the platform performed", async () => {
    const onClose = vi.fn();
    const { getByRole } = render(() => (
      <AnimatedModal onClose={onClose} label="Event details">
        <p>body</p>
      </AnimatedModal>
    ));

    browserCloses(getByRole<HTMLDialogElement>("dialog"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it.each([
    ["in the corner", false],
    ["in a toolbar's bar", true],
  ])("closes via the close button %s", async (_, toolbar) => {
    const onClose = vi.fn();
    const { getByLabelText } = render(() => (
      <AnimatedModal onClose={onClose} label="Event details" toolbar={toolbar}>
        <p>body</p>
      </AnimatedModal>
    ));

    fireEvent.click(getByLabelText("Close"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("keeps the close button outside the scroll container so it cannot scroll away", () => {
    const { getByRole, getByLabelText } = render(() => (
      <AnimatedModal onClose={() => {}} label="Scrollable">
        <p>body</p>
      </AnimatedModal>
    ));

    const panel = getByRole("dialog");
    const close = getByLabelText("Close");
    const scroller = scrollerOf(panel);

    expect(scroller.contains(close)).toBe(false);
    expect(panel.contains(close)).toBe(true);

    expect(panel.className).not.toContain("overflow-y-auto");
    expect(scroller.className).toContain("overflow-y-auto");
    expect(scroller.className).toContain("min-h-0");
    expect(close.className).toContain("bg-ui-surface");
    expect(close.className).not.toContain("bg-transparent");
    expect(close.parentElement!.className.split(/\s+/)).toContain("z-10");

    expect(panel.querySelector("button")).toBe(close);

    expect(scroller.getAttribute("tabindex")).toBe("0");
    expect(scroller.className).toContain("scroll-pt-14");
  });

  it("draws a toolbar's title, action and close button in a bar at the top of the scroller", () => {
    const { getByRole } = render(() => (
      <AnimatedModal
        onClose={() => {}}
        labelledBy="sheet-title"
        toolbar
        title={<h2 id="sheet-title">Mehndi</h2>}
        action={<button type="button">Give RSVP</button>}
      >
        <p>Body</p>
      </AnimatedModal>
    ));
    const close = getByRole("button", { name: "Close" });
    const action = getByRole("button", { name: "Give RSVP" });
    const title = getByRole("heading", { name: "Mehndi" });
    const scroller = scrollerOf(close.closest("dialog")!);
    const bar = close.parentElement!;

    expect(scroller.firstElementChild).toBe(bar);
    expect(bar.contains(title)).toBe(true);
    expect(action.parentElement!.parentElement).toBe(bar);
    expect(action.parentElement!.nextElementSibling).toBe(close);
    expect(title.compareDocumentPosition(action) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(bar.className.split(/\s+/)).toEqual(expect.arrayContaining(["sticky", "top-0", "z-10"]));
    expect(scroller.className).not.toMatch(/(^|\s)pt-(8|16)(\s|$)/);
    expect(bar.className.split(/\s+/)).toContain("min-h-15");
    expect(scroller.className.split(/\s+/)).toContain("scroll-pt-[var(--sheet-bar,3.75rem)]");
  });

  it("keeps the plain top padding without a toolbar", () => {
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details">
        <p>Body</p>
      </AnimatedModal>
    ));
    const scroller = scrollerOf(getByRole("button", { name: "Close" }).closest("dialog")!);
    expect(scroller.className).toContain("pt-8");
  });

  it("hands the scroll container to scrollRef", () => {
    let received: HTMLDivElement | undefined;
    const { getByRole } = render(() => (
      <AnimatedModal onClose={() => {}} label="Event details" scrollRef={(el) => (received = el)}>
        <p>body</p>
      </AnimatedModal>
    ));

    expect(received).toBe(scrollerOf(getByRole("dialog")));
  });

  it("keeps its own bottom padding by default, and drops it for flushBottom", () => {
    const { getByRole, unmount } = render(() => (
      <AnimatedModal onClose={() => {}} label="Default">
        <p>body</p>
      </AnimatedModal>
    ));
    const scroller = scrollerOf(getByRole("dialog"));
    expect(scroller.className).toContain("pb-[max(2.5rem,env(safe-area-inset-bottom))]");
    expect(scroller.className).toContain("md:pb-10");
    unmount();

    const flush = render(() => (
      <AnimatedModal onClose={() => {}} label="Flush" flushBottom>
        <p>body</p>
      </AnimatedModal>
    ));
    const flushScroller = scrollerOf(flush.getByRole("dialog"));
    expect(flushScroller.className).toContain("pb-0");
    expect(flushScroller.className).not.toContain("pb-[max(2.5rem");
    expect(flushScroller.className).not.toContain("md:pb-10");
  });
});

// @vitest-environment happy-dom
import { cleanup, render, screen } from "@tools/solid-testing";
import { flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";

import { toast } from "../src/index";
import { DEFAULT_DURATION, EXIT_MS, resetToasts, toasts } from "../src/store";
import { Toaster } from "../src/Toaster";

afterEach(() => {
  cleanup();
  resetToasts();
  vi.useRealTimers();
});

describe("Toaster", () => {
  it("portals the container to <body>, so an animated ancestor can't trap it", () => {
    // A `transform` on an ancestor makes it the containing block AND a stacking
    // context for a `position: fixed` descendant — the exact mechanism that put
    // the cire RSVP toast behind the sheet it fires under. The portal is what
    // makes that impossible rather than merely discouraged.
    const { container } = render(() => (
      <div style={{ transform: "translateY(0)" }}>
        <Toaster />
      </div>
    ));
    expect(container.querySelector(".ui-toaster")).toBeNull();
    expect(document.body.querySelector(".ui-toaster")).toBeTruthy();
  });

  it("sets NO z-index of its own, and takes the layer from `class`", () => {
    // The library this replaced hardcoded `z-index: 9999` into the container's
    // inline style, which silently beat every class a caller passed and parked
    // toasts above the consent banner. An inline z-index here would be that bug.
    render(() => <Toaster class="z-150" />);
    const el = document.body.querySelector(".ui-toaster") as HTMLElement;
    expect(el.style.zIndex).toBe("");
    expect(el.className).toContain("z-150");
  });

  it("puts the message in an element whose textContent is EXACTLY the message", () => {
    // `cire/invites`'s browser test finds a toast with
    // `[...querySelectorAll("div")].find(d => d.textContent === message)`.
    // Folding the tone word into this element would break that lookup, and with
    // it the two-sided z-index regression guard it protects.
    render(() => <Toaster />);
    toast.error("Could not save");
    flush();
    const match = [...document.querySelectorAll("div")].find(
      (d) => d.textContent === "Could not save",
    );
    expect(match, "no element whose textContent is exactly the message").toBeTruthy();
  });

  it("names the tone for assistive tech without showing the word", () => {
    render(() => <Toaster />);
    toast.error("Could not save");
    flush();
    const sr = document.querySelector(".ui-toast__sr");
    expect(sr?.textContent).toBe("Error: ");
    expect(document.querySelector(".ui-toast__glyph")?.getAttribute("aria-hidden")).toBe("true");
  });

  it("cuts each toast's mark with a mask of its own", () => {
    // Two toasts up at once must not share a mask id: the second mask with the
    // same id would cut every mark with the first one's shape.
    render(() => <Toaster />);
    toast.success("Saved");
    flush();
    toast.error("Could not save");
    flush();
    const marks = [...document.querySelectorAll(".ui-toast__glyph svg")];
    expect(marks).toHaveLength(2);
    const ids = marks.map((svg) => svg.querySelector("mask")?.id);
    expect(new Set(ids).size, `mask ids ${ids.join(", ")}`).toBe(2);
    for (const svg of marks) {
      const mask = svg.querySelector("mask")!;
      expect(svg.querySelector(".ui-toast__mark-ground")?.getAttribute("mask")).toBe(
        `url(#${mask.id})`,
      );
    }
  });

  it("interrupts for an error and waits its turn for a confirmation", () => {
    render(() => <Toaster />);
    toast.error("Could not save");
    flush();
    toast.success("Saved");
    flush();
    const error = document.querySelector(".ui-toast--error")!;
    const success = document.querySelector(".ui-toast--success")!;
    expect(error.getAttribute("role")).toBe("alert");
    expect(error.getAttribute("aria-live")).toBe("assertive");
    expect(success.getAttribute("role")).toBe("status");
    expect(success.getAttribute("aria-live")).toBe("polite");
  });

  it("caps the stack at `limit`, dropping the oldest", () => {
    render(() => <Toaster limit={2} />);
    toast.info("One");
    flush();
    toast.info("Two");
    flush();
    toast.info("Three");
    flush();
    expect(document.querySelectorAll(".ui-toast")).toHaveLength(2);
    expect(screen.queryByText("One")).toBeNull();
    expect(screen.getByText("Three")).toBeTruthy();
  });

  it("pauses the dwell while the pointer is over it, so a toast can be read", () => {
    vi.useFakeTimers();
    render(() => <Toaster />);
    toast.success("Saved", { duration: 60 });
    flush();
    const el = document.querySelector(".ui-toast") as HTMLElement;
    el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    vi.advanceTimersByTime(60 + EXIT_MS + 100);
    flush();
    expect(toasts(), "the toast expired while being read").toHaveLength(1);
  });

  it("runs an action and then dismisses", () => {
    vi.useFakeTimers();
    const onClick = vi.fn();
    render(() => <Toaster />);
    toast.error("Could not save", { action: { label: "Retry", onClick }, duration: 10_000 });
    flush();
    (screen.getByText("Retry") as HTMLButtonElement).click();
    flush();
    expect(onClick).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(EXIT_MS);
    flush();
    expect(toasts()).toHaveLength(0);
  });

  it("offers a dismiss button only when asked", () => {
    vi.useFakeTimers();
    render(() => <Toaster />);
    toast.info("Plain note");
    flush();
    expect(screen.queryByLabelText("Dismiss notification")).toBeNull();
    toast.info("Standing note", { dismissible: true, duration: 10_000 });
    flush();
    const close = screen.getByLabelText("Dismiss notification");
    close.click();
    flush();
    vi.advanceTimersByTime(EXIT_MS);
    flush();
    expect(toasts().map((t) => t.message)).toEqual(["Plain note"]);
  });
});

describe("toast.promise", () => {
  it("turns one spinner into one result, in place", async () => {
    render(() => <Toaster />);
    let settle: (v: string) => void;
    const p = new Promise<string>((r) => {
      settle = r;
    });
    const done = toast.promise(p, {
      loading: "Saving…",
      success: (v) => `Saved ${v}`,
      error: "Failed",
    });
    flush();
    expect(screen.getByText("Saving…")).toBeTruthy();
    expect(document.querySelectorAll(".ui-toast")).toHaveLength(1);

    settle!("draft");
    await done;
    // Same single toast, now the outcome — not a spinner vanishing and a tick
    // appearing elsewhere in the stack.
    expect(document.querySelectorAll(".ui-toast")).toHaveLength(1);
    expect(screen.getByText("Saved draft")).toBeTruthy();
  });

  it("re-throws, so a failed save can't look like a successful one to the caller", async () => {
    render(() => <Toaster />);
    const boom = new Error("nope");
    await expect(
      toast.promise(Promise.reject(boom), {
        loading: "Saving…",
        success: "Saved",
        error: (e) => `Failed: ${(e as Error).message}`,
      }),
    ).rejects.toThrow("nope");
    expect(screen.getByText("Failed: nope")).toBeTruthy();
  });

  it("gives the outcome its own dwell instead of inheriting the spinner's Infinity", async () => {
    vi.useFakeTimers();
    render(() => <Toaster />);
    await toast.promise(Promise.resolve(1), { loading: "Saving…", success: "Saved", error: "No" });
    expect(screen.getByText("Saved")).toBeTruthy();
    // The pointer passing over restarts the clock from the duration the toast
    // holds, so this would hang for ever if the success inherited `loading`'s
    // pinned duration.
    const el = document.querySelector(".ui-toast") as HTMLElement;
    el.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
    el.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
    vi.advanceTimersByTime(DEFAULT_DURATION + EXIT_MS);
    flush();
    expect(toasts()).toHaveLength(0);
  });

  it("hands the caller's options on to the outcome", async () => {
    vi.useFakeTimers();
    render(() => <Toaster />);
    await toast.promise(
      Promise.resolve(1),
      { loading: "Saving…", success: "Saved", error: "No" },
      { duration: 60 },
    );
    vi.advanceTimersByTime(60 + EXIT_MS);
    flush();
    expect(toasts()).toHaveLength(0);
  });
});

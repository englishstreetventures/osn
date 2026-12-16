import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import {
  DiscoveryFilters,
  emptyFilters,
  type DiscoveryFilterValues,
} from "../../src/explore/DiscoveryFilters";

import "../../src/app.css";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      left === 0 ? resolve() : requestAnimationFrame(() => step(left - 1));
    step(n);
  });

function mount(initial: Partial<DiscoveryFilterValues> = {}) {
  const [open, setOpen] = createSignal(false);
  const [value, setValue] = createSignal<DiscoveryFilterValues>({ ...emptyFilters(), ...initial });
  const onOpenChange = vi.fn((next: boolean) => setOpen(next));
  const onApply = vi.fn((next: DiscoveryFilterValues) => setValue(next));
  render(() => (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        More filters
      </button>
      <DiscoveryFilters
        open={open()}
        onOpenChange={onOpenChange}
        signedIn
        value={value()}
        onApply={onApply}
      />
    </>
  ));
  return { open, setOpen, value, onOpenChange, onApply };
}

async function openIt() {
  await userEvent.click(screen.getByRole("button", { name: "More filters" }));
  const panel = await vi.waitFor(() => screen.getByRole("dialog", { name: "More filters" }));
  await frames(1);
  for (const run of panel.getAnimations({ subtree: true })) {
    if (run.timeline instanceof DocumentTimeline) run.finish();
  }
  await frames();
  return panel as HTMLDialogElement;
}

async function closed(panel: HTMLDialogElement) {
  await vi.waitFor(() => expect(panel.open).toBe(false), { timeout: 2000 });
  await new Promise((r) => setTimeout(r, 0));
}

function leaving(panel: HTMLDialogElement) {
  expect(panel.open, "closed at once, with no exit").toBe(true);
  expect(panel.hasAttribute("data-closing")).toBe(true);
}

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

describe("More filters, opened again", () => {
  it("shows the applied value, not an edit left unapplied", async () => {
    mount({ priceMax: 40 });
    let panel = await openIt();
    expect(field("Price max").value).toBe("40");
    await userEvent.fill(field("Price max"), "15");
    await userEvent.keyboard("{Escape}");
    await closed(panel);

    panel = await openIt();
    expect(field("Price max").value).toBe("40");
  });

  it("drops a location that arrives after the opening that asked for it has closed", async () => {
    let answer: PositionCallback | undefined;
    vi.spyOn(navigator.geolocation, "getCurrentPosition").mockImplementation((ok) => {
      answer = ok;
    });
    mount();
    let panel = await openIt();
    await userEvent.click(screen.getByRole("button", { name: "Use my location" }));
    expect(
      (screen.getByRole("button", { name: "Use my location" }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await userEvent.keyboard("{Escape}");
    await closed(panel);

    panel = await openIt();
    answer!({ coords: { latitude: 51.5, longitude: -0.1 } } as GeolocationPosition);
    await frames();
    const button = screen.getByRole("button", { name: "Use my location" }) as HTMLButtonElement;
    expect(button.disabled).toBe(false);
    expect(panel.textContent).not.toContain("Using your location");
  });
});

describe("More filters, closing", () => {
  it("plays the exit on Apply, applies the draft, and gives the focus back", async () => {
    const { onApply, onOpenChange } = mount();
    const panel = await openIt();
    await userEvent.fill(field("Price max"), "30");
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    await frames(1);
    leaving(panel);
    expect(onApply).toHaveBeenCalledWith(expect.objectContaining({ priceMax: 30 }));
    await closed(panel);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "More filters" }));
  });

  it("plays the exit on Escape, and says so once", async () => {
    const { onOpenChange, onApply } = mount();
    const panel = await openIt();
    await userEvent.keyboard("{Escape}");
    await frames(1);
    leaving(panel);
    await closed(panel);
    expect(onOpenChange.mock.calls).toEqual([[false]]);
    expect(onApply).not.toHaveBeenCalled();
  });
});

describe("More filters, on a short window", () => {
  it("opens with the focus on From, not on the box that scrolls", async () => {
    await page.viewport(390, 440);
    mount();
    await openIt();
    expect(document.activeElement).toBe(field("From"));
  });

  it("keeps its title at the top with the fade under it as the fields scroll", async () => {
    await page.viewport(390, 440);
    mount();
    const panel = await openIt();
    const header = screen.getByRole("heading", { name: "More filters" }).parentElement!;
    const scroller = header.parentElement!;
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
    scroller.scrollTop = scroller.scrollHeight;
    await frames();
    const edge = panel.getBoundingClientRect().top + panel.clientTop;
    expect(Math.abs(header.getBoundingClientRect().top - edge)).toBeLessThanOrEqual(0.5);
    expect(Number(getComputedStyle(header, "::after").opacity)).toBe(1);
    expect(getComputedStyle(header).backgroundColor).toBe(getComputedStyle(panel).backgroundColor);
    await page.screenshot({
      path: "__screenshots__/DiscoveryFilters.browser.test.tsx/390x440-end.png",
    });
  });
});

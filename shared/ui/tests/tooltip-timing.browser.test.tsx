import { render, screen } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";

import { Tooltip } from "../src/ui/tooltip";
import { firstEvent, frames, movePointer, wait, watchNodes } from "./test-support/motion";

import "./test-support/tailwind.css";

const COOL = 450;

const OPEN_DELAY = 400;

const SKIP_WINDOW = 300;

const PANEL = '[role="tooltip"]';

const panels = () => [...document.querySelectorAll<HTMLElement>(PANEL)];
const panelSaying = (text: string) => panels().find((p) => p.textContent === text) ?? null;

async function waitForPanel(text: string): Promise<HTMLElement> {
  return vi.waitFor(
    () => {
      const found = panelSaying(text);
      if (!found) throw new Error(`no panel saying "${text}"`);
      return found;
    },
    { timeout: 3000, interval: 5 },
  );
}

async function moveAway() {
  await userEvent.hover(screen.getByRole("button", { name: "Away" }));
  await vi.waitFor(() => expect(panels()).toEqual([]), { timeout: 2000 });
  await wait(COOL);
}

afterEach(async () => {
  if (panels().length > 0) await moveAway();
});

function Badges(props: { first?: boolean }) {
  return (
    <div style={{ padding: "160px 40px" }}>
      <Show when={props.first ?? true}>
        <Tooltip text="First explained">
          <span data-testid="first">First</span>
        </Tooltip>
      </Show>
      <Tooltip text="Second explained">
        <span data-testid="second">Second</span>
      </Tooltip>
      <button type="button" style={{ "margin-left": "240px" }}>
        Away
      </button>
    </div>
  );
}

describe("Tooltip timing", () => {
  it("waits before it opens on a cold hover", async () => {
    render(() => <Badges />);
    const entered = firstEvent(screen.getByTestId("first"), "pointerenter");
    const watch = watchNodes(PANEL);
    await userEvent.hover(screen.getByTestId("first"));
    const panel = await waitForPanel("First explained");
    watch.stop();
    const waited = watch.added.find((s) => s.node === panel)!.at - entered();
    expect(waited).toBeGreaterThanOrEqual(OPEN_DELAY - 20);
    expect(waited).toBeLessThan(OPEN_DELAY + 300);
  });

  it("stays while the pointer crosses onto it, and goes once the pointer leaves it", async () => {
    render(() => <Badges />);
    await userEvent.hover(screen.getByTestId("first"));
    const panel = await waitForPanel("First explained");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    await movePointer({ selector: '[role="tooltip"]', steps: 30 });
    await wait(150);
    expect(panelSaying("First explained")).toBe(panel);
    await userEvent.hover(screen.getByRole("button", { name: "Away" }));
    await vi.waitFor(() => expect(panels()).toEqual([]), { timeout: 1000 });
    await wait(COOL);
  });

  it("stays while the pointer leaves the label by its side and rises onto a wider panel", async () => {
    render(() => (
      <div style={{ padding: "160px 160px" }}>
        <Tooltip text="A much longer explanation than the label it explains">
          <span data-testid="short">Hi</span>
        </Tooltip>
        <button type="button" style={{ "margin-left": "240px" }}>
          Away
        </button>
      </div>
    ));
    const label = screen.getByTestId("short");
    await userEvent.hover(label);
    const panel = await waitForPanel("A much longer explanation than the label it explains");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const own = label.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(box.right).toBeGreaterThan(own.right + 40);
    await movePointer({ selector: '[data-testid="short"]', x: 0.5, y: 0.7, steps: 2 });
    await movePointer({ selector: '[role="tooltip"]', x: 0.92, y: 0.6, steps: 24 });
    await wait(150);
    expect(panelSaying("A much longer explanation than the label it explains")).toBe(panel);
  });

  it("stays while the pointer leaves the label by its side and drops onto a wider panel flipped below", async () => {
    render(() => (
      <div style={{ padding: "4px 160px" }}>
        <Tooltip text="A much longer explanation than the label it explains">
          <span data-testid="short">Hi</span>
        </Tooltip>
        <button type="button" style={{ "margin-left": "240px" }}>
          Away
        </button>
      </div>
    ));
    const label = screen.getByTestId("short");
    await userEvent.hover(label);
    const panel = await waitForPanel("A much longer explanation than the label it explains");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    expect(panel.dataset.side).toBe("bottom");
    const own = label.getBoundingClientRect();
    const box = panel.getBoundingClientRect();
    expect(box.right).toBeGreaterThan(own.right + 40);
    await movePointer({ selector: '[data-testid="short"]', x: 0.5, y: 0.3, steps: 2 });
    await movePointer({ selector: '[role="tooltip"]', x: 0.92, y: 0.1, steps: 24 });
    await wait(150);
    expect(panelSaying("A much longer explanation than the label it explains")).toBe(panel);
  });

  it("goes once the pointer comes to rest between the label and the panel", async () => {
    render(() => <Badges />);
    await userEvent.hover(screen.getByTestId("first"));
    const panel = await waitForPanel("First explained");
    await Promise.all(panel.getAnimations().map((a) => a.finished));
    const label = screen.getByRole("button", { name: "First" }).getBoundingClientRect();
    const gap = panel.getBoundingClientRect().bottom;
    const y = (gap + label.top) / 2;
    expect(label.top - gap).toBeGreaterThan(2);
    await movePointer({
      selector: 'button:has([data-testid="first"])',
      y: (y - label.top) / label.height,
      steps: 3,
    });
    expect(panelSaying("First explained")).toBe(panel);
    await vi.waitFor(() => expect(panels()).toEqual([]), { timeout: 400, interval: 5 });
    await wait(COOL);
  });

  it("opens a neighbour at once and still, from its first frame", async () => {
    render(() => <Badges />);
    await userEvent.hover(screen.getByTestId("first"));
    const first = await waitForPanel("First explained");
    await Promise.all(first.getAnimations().map((a) => a.finished));
    expect(first.getAnimations()).toHaveLength(1);

    const watch = watchNodes(PANEL);
    await userEvent.hover(screen.getByTestId("second"));
    const second = await waitForPanel("Second explained");
    await frames();
    watch.stop();

    expect(watch.added.map((s) => s.instant)).toEqual([true]);
    expect(second.hasAttribute("data-instant")).toBe(true);
    expect(second.getAnimations()).toHaveLength(0);
    expect(panels()).toEqual([second]);
  });

  it("opens the next panel at once and still within the skip window after one has gone", async () => {
    render(() => <Badges />);
    const firstBadge = screen.getByTestId("first");
    const secondBadge = screen.getByTestId("second");
    await userEvent.hover(firstBadge);
    const first = await waitForPanel("First explained");
    await Promise.all(first.getAnimations().map((a) => a.finished));

    const left = firstEvent(firstBadge, "pointerleave");
    await userEvent.hover(screen.getByRole("button", { name: "Away" }));
    await vi.waitFor(() => expect(panels()).toEqual([]), { timeout: 1000, interval: 5 });
    await wait(20);

    const entered = firstEvent(secondBadge, "pointerenter");
    const watch = watchNodes(PANEL);
    await userEvent.hover(secondBadge);
    const second = await waitForPanel("Second explained");
    await frames();
    watch.stop();

    expect(
      entered() - left(),
      "the hover landed after the skip window, so this run tested nothing",
    ).toBeLessThan(SKIP_WINDOW);
    expect(watch.added.map((s) => s.instant)).toEqual([true]);
    expect(watch.added[0]!.at - entered()).toBeLessThan(50);
    expect(second.getAnimations()).toHaveLength(0);
    await moveAway();
  });

  it("animates a later panel once the skip window has passed", async () => {
    render(() => <Badges />);
    await userEvent.hover(screen.getByTestId("first"));
    await waitForPanel("First explained");
    await moveAway();

    await userEvent.hover(screen.getByTestId("second"));
    const second = await waitForPanel("Second explained");
    expect(second.hasAttribute("data-instant")).toBe(false);
    expect(second.getAnimations()).toHaveLength(1);
  });

  it("closes a hover's panel when the keyboard opens another, which shows at once and still", async () => {
    render(() => <Badges />);
    await userEvent.hover(screen.getByTestId("second"));
    await waitForPanel("Second explained");
    await userEvent.tab();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "First" }));
    const first = await waitForPanel("First explained");
    await frames();
    expect(first.hasAttribute("data-instant")).toBe(true);
    expect(first.getAnimations()).toHaveLength(0);
    expect(panels()).toEqual([first]);
    (document.activeElement as HTMLElement).blur();
    await moveAway();
  });

  it("keeps nothing from a panel that unmounted while open", async () => {
    const [first, setFirst] = createSignal(true);
    render(() => <Badges first={first()} />);
    await userEvent.hover(screen.getByTestId("first"));
    await waitForPanel("First explained");
    setFirst(false);
    await moveAway();

    const entered = firstEvent(screen.getByTestId("second"), "pointerenter");
    const watch = watchNodes(PANEL);
    await userEvent.hover(screen.getByTestId("second"));
    const second = await waitForPanel("Second explained");
    watch.stop();
    const waited = watch.added.find((s) => s.node === second)!.at - entered();
    expect(waited).toBeGreaterThanOrEqual(OPEN_DELAY - 20);
    expect(waited).toBeLessThan(OPEN_DELAY + 300);
    expect(second.hasAttribute("data-instant")).toBe(false);
    expect(second.getAnimations()).toHaveLength(1);
  });
});

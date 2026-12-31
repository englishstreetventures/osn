import { contrastRatio, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

import "../../src/styles/global.css";
import { setThemePreference } from "../../src/lib/preferences";

vi.mock("../../src/lib/touch-feedback", () => ({
  haptic: () => {},
  hapticsAvailable: () => false,
}));

import CommandPalette from "../../src/components/CommandPalette";
import type { WeddingSummary } from "../../src/lib/wedding-summary";
import { focusInk } from "../test-support/focus-ink";
import { backdrop, over } from "../test-support/painted";

const RUTH: WeddingSummary = {
  id: "wed_1",
  slug: "ruth-and-vik",
  displayName: "Ruth & Vik",
  role: "owner",
  tier: "ivory",
  entitlements: [],
  guestCap: 100,
};

afterEach(async () => {
  vi.restoreAllMocks();
  cleanup();
  setThemePreference("system");
  await commands.emulateMedia({ reducedMotion: "no-preference", forcedColors: "none" });
});

function mount(wedding: WeddingSummary | null = RUTH) {
  const [open, setOpen] = createSignal(true);
  render(() => (
    <CommandPalette
      open={open()}
      onOpenChange={setOpen}
      wedding={wedding}
      weddings={wedding ? [wedding] : []}
      onModule={() => {}}
      onWedding={() => {}}
      onAll={() => {}}
      onSecurity={() => {}}
      onSignOut={() => {}}
    />
  ));
  return { open, setOpen };
}

async function parts() {
  const panel = await screen.findByRole("dialog", { name: "Command palette" });
  const scrim = document.querySelector<HTMLElement>('[data-slot="dialog-backdrop"]')!;
  expect(scrim.hasAttribute("data-open")).toBe(true);
  return { panel, scrim };
}

function resolved(property: "animationDuration" | "animationTimingFunction", token: string) {
  const probe = document.createElement("div");
  probe.style[property] = `var(${token})`;
  document.body.append(probe);
  const value = getComputedStyle(probe)[property];
  probe.remove();
  return value;
}

function firstFrame(element: HTMLElement) {
  const running = element.getAnimations();
  expect(running.length).toBeGreaterThan(0);
  for (const animation of running) {
    animation.pause();
    animation.currentTime = 0;
  }
  return getComputedStyle(element);
}

describe("the command palette's arrival", () => {
  it("rises from below its place with no sideways offset, transparent at the first frame", async () => {
    mount();
    const { panel } = await parts();
    const style = firstFrame(panel);
    const matrix = new DOMMatrixReadOnly(style.transform);
    expect(matrix.m41).toBe(0);
    expect(matrix.m42).toBeGreaterThan(0);
    expect(matrix.a).toBeLessThan(1);
    expect(matrix.a).toBeGreaterThan(0.95);
    expect(Number.parseFloat(style.opacity)).toBeLessThan(1);
    const [x, y] = style.transformOrigin.split(" ").map(Number.parseFloat);
    expect(x).toBeCloseTo(panel.offsetWidth / 2, 0);
    expect(y).toBeCloseTo(panel.offsetHeight / 2, 0);
  });

  it("runs the panel and the scrim on --dur-base with --ease-out", async () => {
    mount();
    const { panel, scrim } = await parts();
    for (const part of [panel, scrim]) {
      const style = getComputedStyle(part);
      expect(style.animationDuration).toBe(resolved("animationDuration", "--dur-base"));
      expect(style.animationTimingFunction).toBe(resolved("animationTimingFunction", "--ease-out"));
    }
    const scrimStart = firstFrame(scrim);
    expect(Number.parseFloat(scrimStart.opacity)).toBeLessThan(1);
  });

  it("leaves in one frame, panel and scrim together", async () => {
    const { setOpen } = mount();
    const { panel, scrim } = await parts();
    await Promise.all([...panel.getAnimations(), ...scrim.getAnimations()].map((a) => a.finished));
    setOpen(false);
    await new Promise(requestAnimationFrame);
    expect(panel.isConnected).toBe(false);
    expect(scrim.isConnected).toBe(false);
  });

  it("leaves in one frame with a transition running inside it", async () => {
    const { setOpen } = mount();
    const { panel, scrim } = await parts();
    await Promise.all([...panel.getAnimations(), ...scrim.getAnimations()].map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const field = screen.getByRole("combobox", { name: /search commands/i });
      field.classList.add("slow-fade");
      field.style.opacity = "0.5";
      expect(field.getAnimations().length).toBeGreaterThan(0);

      setOpen(false);
      await new Promise(requestAnimationFrame);
      expect(panel.isConnected).toBe(false);
      expect(scrim.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });

  it("leaves in one frame when closed while it is still arriving", async () => {
    const root = document.documentElement.style;
    root.setProperty("--motion-scale", "10");
    try {
      const { setOpen } = mount();
      const { panel, scrim } = await parts();
      const arrivals = [panel, scrim].map((part) => part.getAnimations());
      expect(arrivals.map((running) => running.length)).toEqual([1, 1]);
      await Promise.all(arrivals.flat().map((a) => a.ready));
      await new Promise(requestAnimationFrame);
      for (const arrival of arrivals.flat()) {
        expect(arrival.playState).toBe("running");
        expect(Number(arrival.currentTime)).toBeGreaterThan(0);
      }
      setOpen(false);
      await new Promise(requestAnimationFrame);
      expect(panel.isConnected).toBe(false);
      expect(scrim.isConnected).toBe(false);
    } finally {
      root.removeProperty("--motion-scale");
    }
  });

  it("appears at once under reduced motion", async () => {
    await commands.emulateMedia({ reducedMotion: "reduce" });
    mount();
    const { panel, scrim } = await parts();
    for (const part of [panel, scrim]) {
      expect(Number.parseFloat(getComputedStyle(part).animationDuration)).toBeLessThan(0.001);
      const running = part.getAnimations();
      expect(running.length).toBeGreaterThan(0);
      for (const animation of running) {
        expect(Number(animation.effect?.getComputedTiming().endTime)).toBeLessThan(1);
      }
    }
    await vi.waitFor(
      () => {
        for (const part of [panel, scrim]) expect(part.getAnimations(), "an arrival").toEqual([]);
      },
      { timeout: 5000 },
    );
    expect(getComputedStyle(panel).opacity).toBe("1");
    expect(getComputedStyle(panel).transform).toBe("none");
  });
});

function mountBehindOpener() {
  const [open, setOpen] = createSignal(false);
  const changes: boolean[] = [];
  render(() => (
    <>
      <button type="button">Search and jump to</button>
      <CommandPalette
        open={open()}
        onOpenChange={(next) => {
          changes.push(next);
          setOpen(next);
        }}
        wedding={RUTH}
        weddings={[RUTH]}
        onModule={() => {}}
        onWedding={() => {}}
        onAll={() => {}}
        onSecurity={() => {}}
        onSignOut={() => {}}
      />
    </>
  ));
  const opener = screen.getByRole("button", { name: "Search and jump to" });
  opener.focus();
  setOpen(true);
  flush();
  return { open, opener, changes };
}

async function focusedField() {
  const field = await screen.findByRole("combobox", { name: /search commands/i });
  await vi.waitFor(() => expect(document.activeElement).toBe(field));
  return field as HTMLInputElement;
}

describe("the command palette's Escape", () => {
  it("closes on one Escape with a query typed and returns the focus", async () => {
    const { open, opener, changes } = mountBehindOpener();
    const { panel } = await parts();
    const field = await focusedField();
    await userEvent.keyboard("gu");
    expect(field.value).toBe("gu");

    await userEvent.keyboard("{Escape}");

    expect(open()).toBe(false);
    await vi.waitFor(() => expect(panel.isConnected).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    expect(changes).toEqual([false]);
  });

  it("closes on one Escape with no query", async () => {
    const { open, opener, changes } = mountBehindOpener();
    const { panel } = await parts();
    await focusedField();

    await userEvent.keyboard("{Escape}");

    expect(open()).toBe(false);
    await vi.waitFor(() => expect(panel.isConnected).toBe(false));
    await vi.waitFor(() => expect(document.activeElement).toBe(opener));
    expect(changes).toEqual([false]);
  });
});

describe("the command palette's list", () => {
  it("wraps a long unbroken query in its empty line, inside the panel", async () => {
    mount();
    await focusedField();
    await userEvent.keyboard("a".repeat(120));

    const empty = await vi.waitFor(() => {
      const line = document.querySelector<HTMLElement>('[data-slot="command-empty"]');
      expect(line?.textContent).toContain("Nothing matches");
      return line!;
    });
    expect(empty.scrollWidth).toBeLessThanOrEqual(empty.clientWidth);
  });

  it("scrolls the highlighted row into view while the field keeps the focus", async () => {
    mount();
    const list = await screen.findByRole("listbox", { name: "Commands" });
    const field = screen.getByRole("combobox", { name: /search commands/i });
    await vi.waitFor(() => expect(document.activeElement).toBe(field));
    expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);

    await userEvent.keyboard("{End}");

    await vi.waitFor(() => {
      const row = document.getElementById(field.getAttribute("aria-activedescendant")!)!;
      expect(row.textContent).toContain("Sign out");
      const shown = list.getBoundingClientRect();
      const box = row.getBoundingClientRect();
      expect(box.top).toBeGreaterThanOrEqual(shown.top - 0.5);
      expect(box.bottom).toBeLessThanOrEqual(shown.bottom + 0.5);
    });
    expect(list.scrollTop).toBeGreaterThan(0);
    expect(document.activeElement).toBe(field);
  });
});

describe("the command palette's theme row", () => {
  it("switches the theme at once, with no view transition", async () => {
    setThemePreference("dark");
    const { open } = mount(null);
    const start = vi.spyOn(document, "startViewTransition");

    await userEvent.type(screen.getByRole("combobox", { name: /search commands/i }), "light");
    expect(screen.getByRole("option", { name: /switch to light theme/i })).toBeTruthy();
    await userEvent.keyboard("{Enter}");

    expect(open()).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(document.documentElement.dataset.theme).toBe("light");
  });
});

const rows = () => screen.getAllByRole("option");
const ringed = () =>
  rows().flatMap((row, i) => (getComputedStyle(row).outlineStyle === "none" ? [] : [i]));

async function openSettled() {
  mount();
  const { panel } = await parts();
  const field = await focusedField();
  await Promise.all(panel.getAnimations().map((a) => a.finished));
  return { panel, field };
}

describe("the command palette's keyboard row", () => {
  it.each(["light", "dark"] as const)(
    "draws an inset focus ring at 3:1 or more on the panel and on its wash, %s",
    async (ramp) => {
      setThemePreference(ramp);
      const { panel } = await openSettled();
      await userEvent.keyboard("{ArrowDown}");
      expect(ringed()).toEqual([1]);
      const row = rows()[1]!;
      await Promise.all(row.getAnimations().map((a) => a.finished));
      const style = getComputedStyle(row);
      expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
        "solid",
        "2px",
        "-2px",
      ]);
      expect(style.outlineColor).toBe(focusInk());
      const ground = backdrop(panel);
      const washed = backdrop(row);
      expect(washed).not.toBe(ground);
      for (const behind of [ground, washed]) {
        const ratio = contrastRatio(over(style.outlineColor, behind), behind)!;
        expect(ratio, `the ring on ${behind}`).toBeGreaterThanOrEqual(WCAG_UI_MIN);
      }
    },
  );

  it("rings the row Enter runs, on opening and after typing", async () => {
    await openSettled();
    expect(ringed()).toEqual([0]);
    await userEvent.keyboard("{ArrowDown}");
    await userEvent.keyboard("e");
    expect(ringed()).toEqual([0]);
  });

  it("drops the ring under the pointer and takes it back with the keys or as the pointer leaves", async () => {
    const { field } = await openSettled();
    await userEvent.hover(rows()[2]!);
    expect(rows()[2]!.hasAttribute("data-highlighted")).toBe(true);
    await userEvent.keyboard("{Shift}");
    expect(ringed()).toEqual([]);

    await userEvent.keyboard("{ArrowDown}");
    expect(ringed()).toEqual([3]);

    await userEvent.hover(rows()[1]!);
    expect(ringed()).toEqual([]);
    await userEvent.keyboard("{Home}");
    expect(ringed()).toEqual([0]);

    await userEvent.hover(rows()[1]!);
    await userEvent.hover(field);
    expect(rows()[1]!.hasAttribute("data-highlighted")).toBe(true);
    expect(ringed()).toEqual([1]);
  });
});

const highlighted = () => rows().findIndex((row) => row.hasAttribute("data-highlighted"));

describe("the command palette's row after the pointer", () => {
  it("takes the ring back on every key that steps the highlight", async () => {
    const steps = new Map(
      /Mac/.test(navigator.platform)
        ? [
            ["{Control>}n{/Control}", 3],
            ["{Control>}p{/Control}", 1],
          ]
        : [],
    );
    const { field } = await openSettled();
    for (const key of [
      "{ArrowDown}",
      "{ArrowUp}",
      "{PageDown}",
      "{PageUp}",
      "{Home}",
      "{End}",
      "{Control>}n{/Control}",
      "{Control>}p{/Control}",
    ]) {
      await userEvent.hover(field);
      await userEvent.hover(rows()[2]!);
      expect(ringed(), `under the pointer, before ${key}`).toEqual([]);
      await userEvent.keyboard(key);
      expect(ringed(), `after ${key}`).toEqual([highlighted()]);
      expect(highlighted(), `the row ${key} reaches`).toBe(steps.get(key) ?? highlighted());
    }
  });

  it("rings the first row once a letter is typed", async () => {
    await openSettled();
    await userEvent.hover(rows()[2]!);
    expect(ringed()).toEqual([]);
    await userEvent.keyboard("e");
    expect(ringed()).toEqual([0]);
  });

  it("rings the first row on opening again", async () => {
    const { setOpen } = mount();
    await focusedField();
    await userEvent.hover(rows()[2]!);
    expect(ringed()).toEqual([]);
    setOpen(false);
    await vi.waitFor(() => expect(screen.queryByRole("listbox")).toBeNull());
    setOpen(true);
    await focusedField();
    expect(ringed()).toEqual([0]);
  });

  it("keeps the ring where it was as a finger moves over another row", async () => {
    await openSettled();
    const move = new PointerEvent("pointermove", { pointerType: "touch", bubbles: true });
    rows()[2]!.dispatchEvent(move);
    flush();
    expect(ringed()).toEqual([0]);
  });

  it("outlines the row the pointer lit under a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    await openSettled();
    await userEvent.hover(rows()[2]!);
    const style = getComputedStyle(rows()[2]!);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "-2px",
    ]);
    expect(ringed()).toEqual([2]);
  });
});

describe("the command palette's search row", () => {
  it("draws a solid 2px outline inside the panel, and none on the input, under a contrast theme", async () => {
    await commands.emulateMedia({ forcedColors: "active" });
    const { panel, field } = await openSettled();
    expect(field.matches(":focus-visible")).toBe(true);
    const row = field.parentElement!;
    const style = getComputedStyle(row);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "-2px",
    ]);
    expect(getComputedStyle(field).outlineStyle).toBe("none");
    const box = row.getBoundingClientRect();
    const around = panel.getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(around.top);
    expect(box.left).toBeGreaterThanOrEqual(around.left);
    expect(box.right).toBeLessThanOrEqual(around.right);
    expect(box.bottom).toBeLessThanOrEqual(around.bottom);
    expect(Number.parseFloat(style.borderTopLeftRadius)).toBeGreaterThanOrEqual(
      Number.parseFloat(getComputedStyle(panel).borderTopLeftRadius),
    );
  });

  it("draws no outline outside a contrast theme", async () => {
    const { field } = await openSettled();
    expect(getComputedStyle(field.parentElement!).outlineStyle).toBe("none");
    expect(getComputedStyle(field).outlineStyle).toBe("none");
  });
});

import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { commands, userEvent } from "vitest/browser";

import SegmentedTabs, { type SegmentedItem } from "../src/segmented-tabs";
import { backdropLayers, composite, inkRatio, ratio } from "./test-support/paint";

import "./test-support/tailwind.css";

const RAMPS = ["dark", "light"] as const;
type Ramp = (typeof RAMPS)[number];

type MediaPreference = { forcedColors?: "active" | "none" };
const emulateMedia = (options: MediaPreference) =>
  (commands as unknown as { emulateMedia: (o: MediaPreference) => Promise<void> }).emulateMedia(
    options,
  );

afterEach(async () => {
  await emulateMedia({ forcedColors: "none" });
  cleanup();
});

const settle = (ms = 450) => new Promise((resolve) => setTimeout(resolve, ms));

function Ramp(props: { ramp: Ramp; children: JSX.Element; style?: JSX.CSSProperties }) {
  return (
    <div
      data-ramp={props.ramp === "light" ? "light" : undefined}
      class="bg-ui-ground p-4"
      style={props.style}
    >
      {props.children}
    </div>
  );
}

const FIVE: SegmentedItem<string>[] = [
  { value: "hero", label: "Hero" },
  { value: "story", label: "Our story" },
  { value: "welcome", label: "Welcome" },
  { value: "events", label: "Events" },
  { value: "closing", label: "Closing" },
];

function Strip(props: { ramp?: Ramp; initial?: string; scroll?: boolean; width?: string }) {
  const [value, setValue] = createSignal(props.initial ?? "hero");
  return (
    <Ramp ramp={props.ramp ?? "dark"} style={props.width ? { width: props.width } : undefined}>
      <SegmentedTabs
        items={FIVE}
        value={value()}
        onChange={setValue}
        label="Sections"
        semantics="tabs"
        scroll={props.scroll}
      />
    </Ramp>
  );
}

function glass(): HTMLElement {
  return document.querySelector<HTMLElement>("[data-segmented-glass]")!;
}

describe("the glass", () => {
  it("lands on the chosen item after a change", async () => {
    const warned = vi.spyOn(console, "warn");
    onTestFinished(() => warned.mockRestore());
    render(() => <Strip />);
    await settle();
    await userEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(glass().style.transition).toContain("--ease-glide");
    await settle(700);
    const item = screen.getByRole("tab", { name: "Events" }).getBoundingClientRect();
    const box = glass().getBoundingClientRect();
    expect(Math.abs(box.left - item.left)).toBeLessThan(0.5);
    expect(Math.abs(box.top - item.top)).toBeLessThan(0.5);
    expect(Math.abs(box.width - item.width)).toBeLessThan(0.5);
    expect(Math.abs(box.height - item.height)).toBeLessThan(0.5);
    const untracked = warned.mock.calls.filter(([text]) =>
      String(text).includes("[STRICT_READ_UNTRACKED]"),
    );
    expect(untracked).toEqual([]);
  });

  for (const ramp of RAMPS) {
    it(`is lit and frosted: an inner lip, a light edge, a lift and a blur, ${ramp}`, async () => {
      render(() => <Strip ramp={ramp} />);
      await settle();
      const pane = getComputedStyle(glass());
      const shadows = pane.boxShadow.split(/,(?![^(]*\))/).map((s) => s.trim());
      expect(shadows.filter((s) => s.includes("inset"))).toHaveLength(2);
      expect(shadows.filter((s) => !s.includes("inset")).length).toBeGreaterThanOrEqual(2);
      expect(pane.backdropFilter).toMatch(/blur\(12px\)/);
      expect(pane.backdropFilter).toMatch(/saturate\(1\.6\)/);
    });
  }

  it("shows nothing in a copy that is not displayed", async () => {
    render(() => (
      <div style={{ display: "none" }}>
        <Strip />
      </div>
    ));
    await settle();
    expect(getComputedStyle(glass()).opacity).toBe("0");
  });
});

describe("the strip's size", () => {
  it("is 28px with 22px items, whatever line height it sits in", () => {
    render(() => (
      <div style={{ "line-height": "2em" }}>
        <Strip />
      </div>
    ));
    const list = screen.getByRole("tablist", { name: "Sections" });
    expect(list.getBoundingClientRect().height).toBe(28);
    for (const tab of screen.getAllByRole("tab")) {
      expect(tab.getBoundingClientRect().height).toBe(22);
    }
  });
});

describe("what each label reads against", () => {
  for (const ramp of RAMPS) {
    it(`clears 4.5:1 chosen on the glass, at rest on the track and under the pointer, on the ${ramp} ramp`, async () => {
      render(() => <Strip ramp={ramp} />);
      await settle();
      const list = screen.getByRole("tablist", { name: "Sections" });
      const chosen = screen.getByRole("tab", { name: "Hero" });
      const pane = getComputedStyle(glass());
      expect(pane.opacity).toBe("1");
      expect(pane.backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(pane.backgroundImage).toBe("none");
      const under = [...backdropLayers(list), pane.backgroundColor];
      const chosenRatio = ratio(
        composite([...under, getComputedStyle(chosen).color]),
        composite(under),
      );
      expect(chosenRatio).toBeGreaterThanOrEqual(4.5);

      const idle = screen.getByRole("tab", { name: "Welcome" });
      expect(inkRatio(idle)).toBeGreaterThanOrEqual(4.5);

      const hovered = screen.getByRole("tab", { name: "Events" });
      await userEvent.hover(hovered);
      await settle();
      expect(getComputedStyle(hovered).backgroundColor).not.toBe("rgba(0, 0, 0, 0)");
      expect(inkRatio(hovered)).toBeGreaterThanOrEqual(4.5);
    });
  }
});

describe("the chosen word", () => {
  const word = (tab: HTMLElement) => tab.querySelector<HTMLElement>("[data-label]")!;

  it("is set at medium weight, and the rest at normal weight", async () => {
    render(() => <Strip />);
    await settle();
    expect(getComputedStyle(word(screen.getByRole("tab", { name: "Hero" }))).fontWeight).toBe(
      "500",
    );
    expect(getComputedStyle(word(screen.getByRole("tab", { name: "Events" }))).fontWeight).toBe(
      "400",
    );
    await userEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(getComputedStyle(word(screen.getByRole("tab", { name: "Events" }))).fontWeight).toBe(
      "500",
    );
    expect(getComputedStyle(word(screen.getByRole("tab", { name: "Hero" }))).fontWeight).toBe(
      "400",
    );
  });

  it("moves no choice when the weight moves, and keeps each name the label alone", async () => {
    render(() => <Strip />);
    await settle();
    const widths = () => screen.getAllByRole("tab").map((tab) => tab.getBoundingClientRect().width);
    const before = widths();
    await userEvent.click(screen.getByRole("tab", { name: "Our story" }));
    await settle();
    expect(widths()).toEqual(before);
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual(
      FIVE.map((item) => item.label),
    );
    expect(screen.getByRole("tab", { name: "Our story" })).toBeTruthy();
  });
});

describe("in a contrast theme", () => {
  it("still marks the chosen choice, with an outline the others lack", async () => {
    await emulateMedia({ forcedColors: "active" });
    render(() => <Strip />);
    await settle();
    expect(getComputedStyle(screen.getByRole("tab", { name: "Hero" })).outlineStyle).toBe("solid");
    expect(getComputedStyle(screen.getByRole("tab", { name: "Events" })).outlineStyle).toBe("none");
  });
});

describe("the clock each change runs on", () => {
  function clock(tab: HTMLElement) {
    const style = getComputedStyle(tab);
    return { duration: style.transitionDuration, easing: style.transitionTimingFunction };
  }

  const LADDER = {
    "--dur-fast": "70ms",
    "--dur-base": "170ms",
    "--ease-out": "cubic-bezier(0.1, 0.9, 0.2, 1)",
    "--ease-in-out": "cubic-bezier(0.6, 0, 0.4, 1)",
  } as JSX.CSSProperties;

  it("moves a hover on the fast step and the arriving curve", async () => {
    render(() => (
      <div style={LADDER}>
        <Strip />
      </div>
    ));
    const idle = screen.getByRole("tab", { name: "Events" });
    expect(clock(idle)).toEqual({ duration: "0.07s", easing: "cubic-bezier(0.1, 0.9, 0.2, 1)" });
    await userEvent.hover(idle);
    expect(clock(idle)).toEqual({ duration: "0.07s", easing: "cubic-bezier(0.1, 0.9, 0.2, 1)" });
  });

  it("moves a choice being made on the base step and the in-out curve", async () => {
    render(() => (
      <div style={LADDER}>
        <Strip />
      </div>
    ));
    expect(clock(screen.getByRole("tab", { name: "Hero" }))).toEqual({
      duration: "0.17s",
      easing: "cubic-bezier(0.6, 0, 0.4, 1)",
    });
    await userEvent.click(screen.getByRole("tab", { name: "Events" }));
    expect(clock(screen.getByRole("tab", { name: "Events" }))).toEqual({
      duration: "0.17s",
      easing: "cubic-bezier(0.6, 0, 0.4, 1)",
    });
    expect(clock(screen.getByRole("tab", { name: "Hero" }))).toEqual({
      duration: "0.07s",
      easing: "cubic-bezier(0.1, 0.9, 0.2, 1)",
    });
  });
});

describe("the focus ring", () => {
  it("is the dashboard's 2px ring at 2px, and never fades in", async () => {
    render(() => (
      <>
        <button type="button">Before</button>
        <Strip />
      </>
    ));
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    const tab = screen.getByRole("tab", { name: "Hero" });
    expect(document.activeElement).toBe(tab);
    const style = getComputedStyle(tab);
    expect([style.outlineStyle, style.outlineWidth, style.outlineOffset]).toEqual([
      "solid",
      "2px",
      "2px",
    ]);
    const properties = style.transitionProperty.split(",").map((p) => p.trim());
    expect(properties).not.toContain("all");
    expect(properties.some((p) => p.startsWith("outline"))).toBe(false);
  });
});

describe("a strip that scrolls", () => {
  it("scrolls itself to the chosen item", async () => {
    render(() => <Strip scroll width="150px" />);
    const list = screen.getByRole("tablist", { name: "Sections" });
    const scroller = list.parentElement!;
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
    expect(scroller.scrollLeft).toBe(0);
    screen.getByRole("tab", { name: "Hero" }).focus();
    await userEvent.keyboard("{End}");
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("tab", { name: "Closing" }).getAttribute("aria-selected")).toBe("true");
    expect(scroller.scrollLeft).toBeGreaterThan(0);
    const item = screen.getByRole("tab", { name: "Closing" }).getBoundingClientRect();
    const view = scroller.getBoundingClientRect();
    expect(item.right).toBeLessThanOrEqual(view.right - 4 + 0.5);
  });

  it("opens on a chosen tab past its edge, already in view", async () => {
    render(() => <Strip scroll width="150px" initial="closing" />);
    const scroller = screen.getByRole("tablist", { name: "Sections" }).parentElement!;
    expect(scroller.scrollLeft).toBeGreaterThan(0);
    expect(
      screen.getByRole("tab", { name: "Closing" }).getBoundingClientRect().right,
    ).toBeLessThanOrEqual(scroller.getBoundingClientRect().right - 4 + 0.5);
  });
  it("stays where it is when its value comes to name a tab that has left", () => {
    const [items, setItems] = createSignal(FIVE);
    const [value, setValue] = createSignal("closing");
    render(() => (
      <Ramp ramp="dark" style={{ width: "150px" }}>
        <SegmentedTabs
          items={items()}
          value={value()}
          onChange={setValue}
          label="Sections"
          semantics="tabs"
          scroll
        />
      </Ramp>
    ));
    const scroller = screen.getByRole("tablist", { name: "Sections" }).parentElement!;
    setItems(FIVE.filter((item) => item.value !== "events"));
    flush();
    const start = scroller.scrollLeft;
    expect(start).toBeGreaterThan(0);
    setValue("events");
    flush();
    expect(scroller.scrollLeft).toBe(start);
  });

  it("scrolls back to a choice past its left edge, keeping the ring's room", async () => {
    render(() => <Strip scroll width="150px" initial="closing" />);
    const scroller = screen.getByRole("tablist", { name: "Sections" }).parentElement!;
    const start = scroller.scrollLeft;
    expect(start).toBeGreaterThan(0);
    screen.getByRole("tab", { name: "Closing" }).focus();
    await userEvent.keyboard("{Home}");
    const hero = screen.getByRole("tab", { name: "Hero" });
    expect(document.activeElement).toBe(hero);
    expect(scroller.scrollLeft).toBeLessThan(start);
    expect(hero.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      scroller.getBoundingClientRect().left + 4 - 0.5,
    );
  });

  it("never moves a page that can scroll", async () => {
    render(() => (
      <div
        style={{ width: "200vw", height: "300vh", "padding-top": "150vh", "padding-left": "40vw" }}
      >
        <Strip scroll width="150px" />
      </div>
    ));
    window.scrollTo(200, 0);
    const [x, y] = [window.scrollX, window.scrollY];
    expect([x, y]).toEqual([200, 0]);
    expect(
      screen.getByRole("tablist", { name: "Sections" }).getBoundingClientRect().top,
    ).toBeGreaterThan(window.innerHeight);
    screen.getByRole("tab", { name: "Hero" }).focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowLeft}");
    await userEvent.keyboard("{Enter}");
    expect(screen.getByRole("tab", { name: "Closing" }).getAttribute("aria-selected")).toBe("true");
    expect([window.scrollX, window.scrollY]).toEqual([x, y]);
    window.scrollTo(0, 0);
  });

  it("puts its row-place class on the scroller, so the strip shrinks in its row", async () => {
    render(() => (
      <Ramp ramp="dark">
        <div style={{ display: "flex", width: "150px" }}>
          <SegmentedTabs
            items={FIVE}
            value="hero"
            onChange={() => {}}
            label="Sections"
            semantics="tabs"
            scroll
            class="min-w-0"
          />
          <span style={{ flex: "none", width: "60px" }} />
        </div>
      </Ramp>
    ));
    const scroller = screen.getByRole("tablist", { name: "Sections" }).parentElement!;
    expect(scroller.getBoundingClientRect().width).toBeLessThanOrEqual(98);
    expect(scroller.scrollWidth).toBeGreaterThan(scroller.clientWidth);
  });

  it("draws five dense icons in the room four take, and in less in a narrow container", () => {
    const Dot = () => <svg class="size-3.5 shrink-0" />;
    const strip = (label: string, count: number, dense: boolean) => (
      <SegmentedTabs
        items={FIVE.slice(0, count).map(({ value, label: word }) => ({
          value,
          label: word,
          icon: Dot,
        }))}
        value="hero"
        onChange={() => {}}
        label={label}
        semantics="tabs"
        iconOnly
        dense={dense}
      />
    );
    render(() => (
      <Ramp ramp="dark">
        {strip("Four", 4, false)}
        {strip("Five", 5, true)}
        <div class="@container" style={{ width: "240px" }}>
          {strip("Narrow", 5, true)}
        </div>
      </Ramp>
    ));
    const width = (name: string) =>
      screen.getByRole("tablist", { name }).getBoundingClientRect().width;
    expect(width("Five")).toBeLessThanOrEqual(width("Four"));
    expect(width("Narrow")).toBeLessThan(width("Five"));
  });

  it("shows the start of a choice wider than its strip", async () => {
    render(() => <Strip scroll width="80px" initial="story" />);
    await settle();
    const tab = screen.getByRole("tab", { name: "Our story" });
    const start = () => {
      const strip = tab.closest("[role=tablist]")!.parentElement!.getBoundingClientRect();
      const box = tab.getBoundingClientRect();
      expect(box.width).toBeGreaterThan(strip.width - 8);
      return Math.round(box.left - strip.left);
    };
    expect(start()).toBe(4);
  });

  it("shows the start of a too-wide choice the arrows reach", async () => {
    render(() => <Strip scroll width="80px" initial="hero" />);
    await settle();
    const tab = screen.getByRole("tab", { name: "Our story" });
    const start = () =>
      Math.round(
        tab.getBoundingClientRect().left -
          tab.closest("[role=tablist]")!.parentElement!.getBoundingClientRect().left,
      );
    expect(start()).not.toBe(4);
    screen.getByRole("tab", { name: "Hero" }).focus({ preventScroll: true });
    await userEvent.keyboard("{ArrowRight}");
    await settle();
    expect(start()).toBe(4);
  });
});

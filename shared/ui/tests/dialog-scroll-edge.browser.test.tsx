import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, For } from "solid-js";
import { describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "../src/ui/dialog";
import { Input } from "../src/ui/input";
import { Label } from "../src/ui/label";
import { emulateMedia, frames } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/dialog-scroll-edge.browser.test.tsx/${name}.png`;

const FADE = 16;
const LABEL = 24;

interface Opened {
  panel: HTMLElement;
  header: HTMLElement;
}

async function open(options: {
  presentation?: "centred" | "sheet";
  fields: number;
  title?: () => string;
}): Promise<Opened> {
  render(() => (
    <Dialog defaultOpen>
      <DialogContent presentation={options.presentation}>
        <DialogHeader>
          <DialogTitle>{options.title?.() ?? "Edit organisation"}</DialogTitle>
        </DialogHeader>
        <div class="flex flex-col gap-4 p-4">
          <For each={Array.from({ length: options.fields }, (_, i) => i + 1)}>
            {(n) => (
              <div class="flex flex-col gap-1">
                <Label for={`field-${n}`}>Field {n}</Label>
                <Input id={`field-${n}`} />
              </div>
            )}
          </For>
        </div>
        <DialogFooter>
          <button type="button">Done</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  ));
  const panel = await vi.waitFor(() => {
    const el = screen.getByRole("dialog");
    if (el.hasAttribute("data-starting-style")) throw new Error("its entry has not started");
    return el;
  });
  for (const run of document.getAnimations()) {
    if (run.timeline instanceof DocumentTimeline) run.finish();
  }
  await frames(2);
  const header = screen.getByRole("heading").closest<HTMLElement>("div")!;
  return { panel, header };
}

function focusReach(element: Element): number {
  const style = getComputedStyle(element);
  const outline =
    style.outlineStyle === "none"
      ? 0
      : Number.parseFloat(style.outlineWidth) + Number.parseFloat(style.outlineOffset);
  const spreads = [
    ...style.boxShadow.matchAll(/(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px\s+(-?[\d.]+)px/g),
  ].map((m) => Number.parseFloat(m[4]!));
  return Math.max(outline, 0, ...spreads);
}

const fade = (header: HTMLElement) => Number(getComputedStyle(header, "::after").opacity);

async function scrollTo(panel: HTMLElement, top: number) {
  panel.scrollTop = top;
  await frames(2);
}

const end = (panel: HTMLElement) => panel.scrollHeight - panel.clientHeight;

function headerOffset({ panel, header }: Opened): number {
  const edge = panel.getBoundingClientRect().top + panel.clientTop;
  return header.getBoundingClientRect().top - edge;
}

describe("a sheet taller than 85% of a 390px phone", () => {
  it("keeps the header at the top of the sheet as the body scrolls", async () => {
    await page.viewport(390, 844);
    const opened = await open({ presentation: "sheet", fields: 24 });
    expect(end(opened.panel)).toBeGreaterThan(200);
    for (const top of [end(opened.panel) / 2, end(opened.panel)]) {
      await scrollTo(opened.panel, top);
      expect(Math.abs(headerOffset(opened))).toBeLessThanOrEqual(0.5);
    }
    await page.screenshot({ path: shot("sheet-390-end") });
  });

  it("draws no fade at rest", async () => {
    await page.viewport(390, 844);
    const { panel, header } = await open({ presentation: "sheet", fields: 24 });
    expect(panel.scrollTop).toBe(0);
    expect(fade(header)).toBe(0);
    await page.screenshot({ path: shot("sheet-390-rest") });
  });

  it("brings the fade in over the first 16px and holds it to the end", async () => {
    await page.viewport(390, 844);
    const { panel, header } = await open({ presentation: "sheet", fields: 24 });
    await scrollTo(panel, FADE / 2);
    expect(fade(header)).toBeGreaterThan(0.25);
    expect(fade(header)).toBeLessThan(0.75);
    for (const top of [FADE, end(panel) / 2, end(panel)]) {
      await scrollTo(panel, top);
      expect(fade(header)).toBe(1);
    }
    const band = getComputedStyle(header, "::after");
    expect(band.position).toBe("absolute");
    expect(band.height).toBe(`${FADE}px`);
    expect(band.maskImage).toMatch(/^linear-gradient\(/);
    expect(band.pointerEvents).toBe("none");
    const inner =
      header.getBoundingClientRect().height -
      Number.parseFloat(getComputedStyle(header).borderBottomWidth);
    expect(Number.parseFloat(band.top)).toBeCloseTo(inner, 1);
    await scrollTo(panel, end(panel) / 2);
    await page.screenshot({ path: shot("sheet-390-middle") });
  });

  it("draws no line under the header where the scroll timeline is read", async () => {
    await page.viewport(390, 844);
    const { header } = await open({ presentation: "sheet", fields: 24 });
    expect(CSS.supports("animation-timeline: scroll()")).toBe(true);
    const style = getComputedStyle(header);
    expect(style.borderBottomWidth).toBe("1px");
    expect(style.borderBottomColor).toBe("rgba(0, 0, 0, 0)");
  });

  it("paints the fade from the panel's own surface to clear, under the test palette and a dark surface", async () => {
    await page.viewport(390, 844);
    for (const surface of [undefined, "#242424"]) {
      if (surface) document.documentElement.style.setProperty("--ui-surface", surface);
      const { panel, header } = await open({ presentation: "sheet", fields: 24 });
      await scrollTo(panel, end(panel) / 2);
      const band = getComputedStyle(header, "::after");
      const background = getComputedStyle(panel).backgroundColor;
      expect(band.backgroundColor).toBe(background);
      expect(band.maskImage).toBe("linear-gradient(rgb(0, 0, 0), rgba(0, 0, 0, 0))");
      expect(getComputedStyle(header).backgroundColor).toBe(background);
      await page.screenshot({
        path: shot(`sheet-390-middle-${surface ? "dark-surface" : "palette"}`),
      });
      cleanup();
    }
  });

  it("lets a press inside the fade reach the field under it", async () => {
    await page.viewport(390, 844);
    const { panel, header } = await open({ presentation: "sheet", fields: 24 });
    await scrollTo(panel, end(panel) / 2);
    const box = header.getBoundingClientRect();
    const hit = document.elementFromPoint(box.left + box.width / 2, box.bottom + FADE / 2);
    expect(hit).not.toBeNull();
    expect(header.contains(hit)).toBe(false);
    expect(panel.contains(hit)).toBe(true);
  });

  it.each([
    [
      "half under the header",
      (field: DOMRect, header: DOMRect) => field.top - header.bottom + field.height / 2,
    ],
    [
      "just under the fade's top",
      (field: DOMRect, header: DOMRect) => field.top - header.bottom - FADE / 4,
    ],
  ] as const)(
    "brings a field focused backwards from %s, and its label, out from under the header and the fade",
    async (where, offset) => {
      await page.viewport(390, 844);
      const { panel, header } = await open({ presentation: "sheet", fields: 24 });
      const field = document.getElementById("field-6")!;
      await scrollTo(
        panel,
        panel.scrollTop + offset(field.getBoundingClientRect(), header.getBoundingClientRect()),
      );
      expect(field.getBoundingClientRect().top).toBeLessThan(
        header.getBoundingClientRect().bottom + FADE,
      );
      document.getElementById("field-7")!.focus({ preventScroll: true });
      await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
      expect(document.activeElement).toBe(field);
      await frames(2);
      const reach = focusReach(field);
      expect(reach).toBeGreaterThan(0);
      const clear = header.getBoundingClientRect().bottom + FADE - 0.5;
      expect(field.getBoundingClientRect().top - reach).toBeGreaterThanOrEqual(clear);
      const label = document.querySelector(`label[for="${field.id}"]`)!;
      expect(label.getBoundingClientRect().top).toBeGreaterThanOrEqual(clear);
      await page.screenshot({ path: shot(`sheet-390-focus-back-${where.split(" ").join("-")}`) });
    },
  );

  it("follows a title that wraps with the scroll padding", async () => {
    await page.viewport(390, 844);
    const [title, setTitle] = createSignal("Edit organisation");
    const { panel, header } = await open({ presentation: "sheet", fields: 24, title });
    const padding = () => Number.parseFloat(getComputedStyle(panel).scrollPaddingTop);
    const one = header.getBoundingClientRect().height;
    expect(padding()).toBeCloseTo(one + FADE + LABEL, 0);
    setTitle("A title long enough to wrap onto a second and a third line at 390px wide");
    await vi.waitFor(() => expect(header.getBoundingClientRect().height).toBeGreaterThan(one + 10));
    await vi.waitFor(() =>
      expect(padding()).toBeCloseTo(header.getBoundingClientRect().height + FADE + LABEL, 0),
    );
  });
});

describe("a sheet past its cap, at the start of the focus trap", () => {
  function inView(panel: HTMLElement, control: Element): boolean {
    const box = panel.getBoundingClientRect();
    const top = box.top + panel.clientTop;
    const clear = top + Number.parseFloat(getComputedStyle(panel).scrollPaddingTop);
    const rect = control.getBoundingClientRect();
    return rect.top >= clear - 0.5 && rect.bottom <= top + panel.clientHeight + 0.5;
  }

  it("brings the footer's action into view when Shift+Tab wraps onto it", async () => {
    await page.viewport(390, 844);
    const { panel } = await open({ presentation: "sheet", fields: 24 });
    const done = screen.getByRole("button", { name: "Done" });
    expect(inView(panel, done)).toBe(false);
    document.getElementById("field-1")!.focus();
    await userEvent.keyboard("{Shift>}{Tab}{/Shift}");
    expect(document.activeElement).toBe(done);
    await frames(2);
    expect(inView(panel, done)).toBe(true);
    await page.screenshot({ path: shot("sheet-390-wrap-back") });
  });
});

describe("a title too long for the panel", () => {
  it("stops sticking, so the body and the footer can still be scrolled to", async () => {
    await page.viewport(390, 844);
    const long = () => `Remove ${"Someone With A Very Long Name ".repeat(40)}?`;
    const { panel, header } = await open({ presentation: "sheet", fields: 2, title: long });
    await vi.waitFor(() =>
      expect(header.getBoundingClientRect().height).toBeGreaterThan(panel.clientHeight / 3),
    );
    await vi.waitFor(() => expect(getComputedStyle(header).position).toBe("static"));
    expect(getComputedStyle(panel).getPropertyValue("--ui-dialog-header-height").trim()).toBe(
      "0px",
    );
    await scrollTo(panel, end(panel));
    const done = screen.getByRole("button", { name: "Done" });
    const box = done.getBoundingClientRect();
    expect(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)).toBe(
      done,
    );
    await page.screenshot({ path: shot("sheet-390-long-title-end") });
  });
});

describe("a dialog whose body fits", () => {
  it.each(["no-preference", "reduce"] as const)(
    "draws no fade and no line, and does not scroll (motion: %s)",
    async (reducedMotion) => {
      await emulateMedia({ reducedMotion });
      await page.viewport(390, 844);
      const { panel, header } = await open({ presentation: "sheet", fields: 2 });
      expect(panel.querySelectorAll(":scope > [data-focus-trap]")).toHaveLength(0);
      expect(end(panel)).toBeLessThanOrEqual(0);
      await scrollTo(panel, 40);
      expect(panel.scrollTop).toBe(0);
      expect(fade(header)).toBe(0);
      expect(getComputedStyle(header).borderBottomColor).toBe("rgba(0, 0, 0, 0)");
      await page.screenshot({ path: shot(`sheet-390-fits-${reducedMotion}`) });
    },
  );
});

describe("a card taller than 85% of a 1440×900 window", () => {
  it("is capped at 85% of the window and scrolls under a header that stays", async () => {
    await page.viewport(1440, 900);
    const opened = await open({ presentation: "sheet", fields: 24 });
    const { panel, header } = opened;
    expect(panel.getBoundingClientRect().height).toBeLessThanOrEqual(900 * 0.85 + 0.5);
    expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(end(panel)).toBeGreaterThan(0);
    await scrollTo(panel, end(panel) / 2);
    expect(Math.abs(headerOffset(opened))).toBeLessThanOrEqual(0.5);
    expect(fade(header)).toBe(1);
    await page.screenshot({ path: shot("card-1440-middle") });
  });

  it.each([
    [1440, 900],
    [390, 844],
  ])("caps a centred card the same way at %ipx", async (width, height) => {
    await page.viewport(width, height);
    const { panel, header } = await open({ presentation: "centred", fields: 24 });
    expect(panel.getBoundingClientRect().height).toBeLessThanOrEqual(height * 0.85 + 0.5);
    expect(panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(0);
    expect(end(panel)).toBeGreaterThan(0);
    await scrollTo(panel, end(panel));
    expect(fade(header)).toBe(1);
    await page.screenshot({ path: shot(`centred-${width}-end`) });
  });
});

describe("under reduced motion", () => {
  it("ramps the fade with the scroll, as with motion on, and moves nothing by itself", async () => {
    await emulateMedia({ reducedMotion: "reduce" });
    await page.viewport(390, 844);
    const { panel, header } = await open({ presentation: "sheet", fields: 24 });
    expect(fade(header)).toBe(0);
    await scrollTo(panel, FADE / 4);
    expect(fade(header)).toBeGreaterThan(0.1);
    expect(fade(header)).toBeLessThan(0.4);
    await scrollTo(panel, FADE / 2);
    expect(fade(header)).toBeGreaterThan(0.35);
    expect(fade(header)).toBeLessThan(0.65);
    for (const top of [FADE, end(panel)]) {
      await scrollTo(panel, top);
      expect(fade(header)).toBe(1);
    }
    expect(getComputedStyle(header, "::after").transform).toBe("none");
    const runs = document
      .getAnimations()
      .filter((run) => (run.effect as KeyframeEffect | null)?.target === header);
    expect(runs.length).toBeGreaterThan(0);
    for (const run of runs) {
      expect(run.timeline).toBeInstanceOf(ScrollTimeline);
      expect((run.effect as KeyframeEffect).pseudoElement).toBe("::after");
    }
    await scrollTo(panel, 0);
    expect(fade(header)).toBe(0);
  });
});

describe("where a browser cannot read a scroll timeline", () => {
  function rulesFor(className: string): { rule: CSSStyleRule; within: CSSRule[] }[] {
    const escaped = CSS.escape(className);
    const found: { rule: CSSStyleRule; within: CSSRule[] }[] = [];
    const walk = (rules: CSSRuleList, within: CSSRule[]) => {
      for (const rule of rules) {
        if (rule instanceof CSSStyleRule && rule.selectorText.includes(`.${escaped}`)) {
          found.push({ rule, within });
        }
        if ("cssRules" in rule) walk((rule as CSSGroupingRule).cssRules, [...within, rule]);
      }
    };
    for (const sheet of document.styleSheets) walk(sheet.cssRules, []);
    return found;
  }

  it("keeps the hairline and draws no fade: both changes sit behind @supports", async () => {
    await page.viewport(390, 844);
    const { header } = await open({ presentation: "sheet", fields: 24 });
    const gated = [...header.classList].filter((c) =>
      /border-b-transparent|scroll-edge-fade/.test(c),
    );
    expect(gated).toHaveLength(2);
    for (const className of gated) {
      const rules = rulesFor(className);
      expect(rules.length).toBeGreaterThan(0);
      for (const { within } of rules) {
        expect(
          within.some(
            (r) =>
              r instanceof CSSSupportsRule &&
              /animation-timeline:\s*scroll\(\)/.test(r.conditionText),
          ),
        ).toBe(true);
      }
    }
    expect(header.classList.contains("base:border-ui-hairline")).toBe(true);
  });
});

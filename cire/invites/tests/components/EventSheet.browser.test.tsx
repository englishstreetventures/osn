import { contrastRatio, PALETTE_PRESET_KEYS, WCAG_TEXT_MIN, WCAG_UI_MIN } from "@cire/theme";
import { cleanup, render, within } from "@tools/solid-testing";
import { createSignal, Show } from "solid-js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { cdp, commands, page, userEvent } from "vitest/browser";

import "../../src/styles/page.css";
import { EventCard } from "../../src/components/EventCard";
import { EventSheet, type EventPanel } from "../../src/components/EventSheet";
import { applyPaletteToRoot } from "../../src/components/invite-theme";
import { velocityOf } from "../../src/components/sheet-swipe";
import type { EventSummary, FamilyMember } from "../../src/components/types";

const emulate = (options: { reducedMotion?: "reduce" | "no-preference" }) =>
  (commands as unknown as { emulateMedia: (o: typeof options) => Promise<void> }).emulateMedia(
    options,
  );

const PHONE = [414, 896] as const;

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane, Strathfield",
  dressCodeDescription: "Festive colours",
  dressCodePalette: [{ name: "Marigold", color: "#e8a33d" }],
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const priya: FamilyMember = {
  guestId: "guest-priya",
  firstName: "Priya",
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
};

const party: FamilyMember[] = Array.from({ length: 10 }, (_, i) => ({
  guestId: `guest-${i}`,
  firstName: `Guest${i}`,
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
}));

function Harness(props: { members?: FamilyMember[]; event?: EventSummary }) {
  const [sheet, setSheet] = createSignal<EventPanel | null>(null);
  return (
    <>
      <EventCard
        event={props.event ?? event}
        onRespond={() => setSheet("rsvp")}
        onDetails={() => setSheet("details")}
      />
      <Show when={sheet()} keyed>
        {(panel) => (
          <EventSheet
            event={props.event ?? event}
            panel={panel}
            siteUrl="https://invite.test/w"
            members={props.members ?? [priya]}
            apiUrl="https://api.test"
            onClose={() => setSheet(null)}
          />
        )}
      </Show>
    </>
  );
}

function dialog(): HTMLDialogElement {
  const el = document.querySelector("dialog");
  if (!el) throw new Error("no sheet open");
  return el;
}

function scroller(): HTMLElement {
  return dialog().lastElementChild as HTMLElement;
}

function bar(): HTMLElement {
  return scroller().firstElementChild as HTMLElement;
}

function title(): HTMLElement {
  return document.getElementById(dialog().getAttribute("aria-labelledby")!)!;
}

function wrapperOf(panel: EventPanel): HTMLElement {
  return dialog().querySelector<HTMLElement>(`[data-panel="${panel}"]`)!;
}

function rail(): HTMLElement {
  return dialog().querySelector<HTMLElement>("[data-panel]")!.parentElement!;
}

function button(name: string | RegExp): HTMLButtonElement {
  return within(document.body).getByRole("button", { name }) as HTMLButtonElement;
}

function badge(name: "Give RSVP" | "See details" | "View your RSVP"): HTMLButtonElement {
  return within(dialog()).getByRole("button", { name }) as HTMLButtonElement;
}

function badgeParts() {
  const chip = [...bar().querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") !== "Close",
  )!;
  const [details, rsvp] = [...chip.firstElementChild!.children] as HTMLElement[];
  return { chip, details: details!, rsvp: rsvp! };
}

function opacityOf(el: Element): number {
  return Number(getComputedStyle(el).opacity);
}

function shiftOf(el: Element): number {
  return new DOMMatrix(getComputedStyle(el).transform).m41;
}

function shownIn(box: DOMRect, frame: DOMRect) {
  const left = Math.max(box.left, frame.left);
  return { left, width: Math.max(0, Math.min(box.right, frame.right) - left) };
}

function strandedPunctuation(el: Element): string[] {
  const stranded: string[] = [];
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentElement?.closest(".sr-only")) continue;
    const text = node.textContent ?? "";
    const boxOf = (at: number) => {
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + 1);
      return range.getClientRects()[0];
    };
    for (let i = 1; i < text.length; i++) {
      if (!/[\p{Pd}\p{Pe}\p{Pf}\p{Po}]/u.test(text[i]!)) continue;
      const before = boxOf(i - 1);
      const mark = boxOf(i);
      if (!before || !mark || Math.abs(mark.top - before.top) > mark.height / 2) {
        stranded.push(`${text.slice(Math.max(0, i - 8), i)}|${text[i]}`);
      }
    }
  }
  return stranded;
}

function painted(...layers: string[]): string {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  for (const layer of layers) {
    ctx.fillStyle = layer;
    ctx.fillRect(0, 0, 1, 1);
  }
  const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
  return `rgb(${r}, ${g}, ${b})`;
}

function alphaOf(colour: string): number {
  const canvas = document.createElement("canvas");
  canvas.width = 1;
  canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, 1, 1);
  return ctx.getImageData(0, 0, 1, 1).data[3] ?? 0;
}

function groundUnder(el: Element, content: string): string {
  const fills: string[] = [];
  for (let node: Element | null = el; node; node = node.parentElement) {
    fills.unshift(getComputedStyle(node).backgroundColor);
    if (node === bar()) break;
  }
  return painted(content, ...fills);
}

function cardButton(label: string): HTMLButtonElement {
  return [...document.querySelectorAll("article button")].find(
    (b) => b.textContent === label,
  ) as HTMLButtonElement;
}

async function settle() {
  await new Promise(requestAnimationFrame);
  const running = dialog()
    .getAnimations({ subtree: true })
    .filter((a) => a.effect?.getComputedTiming().endTime !== Infinity);
  await Promise.allSettled(running.map((a) => a.finished));
  await new Promise(requestAnimationFrame);
}

async function settleBadge() {
  await settle();
  await new Promise((resolve) => setTimeout(resolve, 320));
}

let testEnd = new AbortController();

async function hear<T>(
  type: "click" | "pointerup",
  send: () => Promise<void>,
  read: (heardEvent: MouseEvent) => T,
  capture = false,
): Promise<T> {
  const heard = new AbortController();
  const signal = AbortSignal.any([heard.signal, testEnd.signal]);
  let fail: (reason: Error) => void = () => {};
  let deadline: ReturnType<typeof setTimeout> | undefined;
  const arrived = new Promise<T>((resolve, reject) => {
    fail = reject;
    window.addEventListener(
      type,
      (heardEvent) => {
        try {
          resolve(read(heardEvent));
        } catch (error) {
          reject(error);
        }
      },
      { capture, once: true, signal },
    );
  });
  testEnd.signal.addEventListener(
    "abort",
    () => fail(new Error(`the test ended waiting for a ${type}`)),
    { signal: heard.signal },
  );
  const sent = async () => {
    await send();
    deadline = setTimeout(
      () => fail(new Error(`no ${type} reached the window within 3s of its input`)),
      3000,
    );
  };
  try {
    const [value] = await Promise.all([arrived, sent()]);
    return value;
  } finally {
    clearTimeout(deadline);
    heard.abort();
  }
}

function heldOn(
  type: "click" | "pointerup",
  send: () => Promise<void>,
  started: () => Animation[],
): Promise<[Animation, ...Animation[]]> {
  return hear(type, send, () => {
    const [first, ...rest] = started();
    if (!first) throw new Error(`the ${type} started nothing to hold`);
    for (const animation of [first, ...rest]) animation.pause();
    return [first, ...rest];
  });
}

async function nextClick(send: () => Promise<void>): Promise<MouseEvent> {
  const click = await hear("click", send, (heardEvent) => heardEvent, true);
  await new Promise(requestAnimationFrame);
  return click;
}

async function outlast(held: Animation): Promise<void> {
  const length = Number(held.effect!.getComputedTiming().endTime);
  await document.documentElement.animate(null, { duration: 2 * length }).finished;
  expect(held.playState).toBe("paused");
}

const afterTheCloseEvent = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(async () => {
  testEnd.abort();
  testEnd = new AbortController();
  cleanup();
  document.documentElement.style.overflow = "";
  document.documentElement.style.scrollbarGutter = "";
  await emulate({ reducedMotion: "no-preference" });
});

describe("EventSheet — moving between the panels", () => {
  it("goes from the details to the form and back inside one open dialog, losing nothing", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);

    await userEvent.click(cardButton("Event details"));
    await settle();
    const sheet = dialog();
    expect(sheet.matches(":modal")).toBe(true);

    await userEvent.click(badge("Give RSVP"));
    expect(document.activeElement?.textContent).toMatch(/Respond.*Mehndi/);
    expect(document.activeElement?.tagName).toBe("H2");
    expect(bar().contains(document.activeElement)).toBe(true);
    await settle();
    expect(dialog()).toBe(sheet);
    expect(sheet.matches(":modal")).toBe(true);
    expect(getComputedStyle(wrapperOf("details")).display).toBe("none");

    const fieldset = within(sheet).getByRole("group", { name: /priya sharma/i });
    await userEvent.click(within(fieldset).getByText("Attending"));
    await userEvent.click(within(fieldset).getByText("Other").closest("label") as HTMLElement);
    const other = await within(fieldset).findByPlaceholderText(/no onion/i);
    await userEvent.type(other, "no curry leaves");

    await userEvent.click(badge("See details"));
    expect(document.activeElement?.textContent).toMatch(/Details.*Mehndi/);
    await settle();
    expect(getComputedStyle(wrapperOf("rsvp")).display).toBe("none");
    expect(getComputedStyle(wrapperOf("details")).display).not.toBe("none");

    await userEvent.click(badge("Give RSVP"));
    await settle();
    const back = within(sheet).getByRole("group", { name: /priya sharma/i });
    expect(within(back).getByText("Attending").getAttribute("aria-pressed")).toBe("true");
    expect((within(back).getByPlaceholderText(/no onion/i) as HTMLInputElement).value).toBe(
      "no curry leaves",
    );
  });

  it("gives focus back to Event details when closed from the form it led to", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    const opener = cardButton("Event details");

    await userEvent.click(opener);
    await settle();
    await userEvent.click(badge("Give RSVP"));
    await settle();

    await userEvent.keyboard("{Escape}");
    await afterTheCloseEvent();
    expect(document.querySelector("dialog")?.hasAttribute("data-closing")).toBe(true);

    await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("gives focus back to Respond when closed from the details it led to", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    const opener = cardButton("Respond");

    await userEvent.click(opener);
    await settle();
    await userEvent.click(badge("See details"));
    await settle();

    await userEvent.keyboard("{Escape}");
    await afterTheCloseEvent();
    expect(document.querySelector("dialog")?.hasAttribute("data-closing")).toBe(true);

    await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it("puts the guest at the top of the panel they move to", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness members={party} />);
    await userEvent.click(cardButton("Respond"));
    await settle();
    scroller().scrollTop = scroller().scrollHeight;
    expect(scroller().scrollTop).toBeGreaterThan(0);

    await userEvent.click(badge("See details"));
    await settle();

    expect(scroller().scrollTop).toBe(0);
    const heading = document.activeElement as HTMLElement;
    expect(heading.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      scroller().getBoundingClientRect().top,
    );
  });
});

describe("EventSheet — the motion", () => {
  it("slides the form in from the end, and nothing scrolls sideways while it does", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();

    badge("Give RSVP").click();
    const form = wrapperOf("rsvp");
    const [slide] = form.getAnimations();
    expect((slide as CSSAnimation).animationName).toBe("panel-from-end");
    slide!.pause();
    slide!.currentTime = 0;

    const style = getComputedStyle(form);
    expect(Number(style.opacity)).toBe(0);
    expect(new DOMMatrix(style.transform).m41).toBeGreaterThan(0);
    expect(style.pointerEvents).toBe("none");
    expect(scroller().scrollWidth).toBeLessThanOrEqual(scroller().clientWidth);
    const panels = rail();
    expect(getComputedStyle(panels).overflowX).toBe("clip");

    slide!.finish();
    await settle();
    expect(getComputedStyle(form).pointerEvents).toBe("auto");
    expect(getComputedStyle(panels).overflowX).toBe("visible");
  });

  it("slides the details in from the start", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Respond"));
    await settle();

    badge("See details").click();
    const [slide] = wrapperOf("details").getAnimations();
    expect((slide as CSSAnimation).animationName).toBe("panel-from-start");
    slide!.pause();
    slide!.currentTime = 0;
    expect(new DOMMatrix(getComputedStyle(wrapperOf("details")).transform).m41).toBeLessThan(0);
    slide!.finish();
  });

  it("does not slide in the panel the sheet opens on", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Respond"));

    expect(wrapperOf("rsvp").getAnimations()).toHaveLength(0);
    await settle();
  });

  it("seats the form's action bar on the scrollport's edge after arriving from the details", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness members={party} />);
    await userEvent.click(cardButton("Event details"));
    await settle();

    await userEvent.click(badge("Give RSVP"));
    await settle();

    const actionBar = button("Save").parentElement as HTMLElement;
    const gap =
      scroller().getBoundingClientRect().bottom - actionBar.getBoundingClientRect().bottom;
    expect(Math.abs(gap)).toBeLessThan(1);
  });

  it("switches at once under reduced motion", async () => {
    await emulate({ reducedMotion: "reduce" });
    await page.viewport(1280, 900);
    render(() => <Harness />);
    await userEvent.click(cardButton("Respond"));
    await settle();

    badge("See details").click();
    const details = wrapperOf("details");
    expect(Number.parseFloat(getComputedStyle(details).animationDuration)).toBeLessThan(0.001);
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);

    expect(Number(getComputedStyle(details).opacity)).toBe(1);
    expect(getComputedStyle(details).transform).toBe("none");
    expect(
      dialog()
        .getAnimations()
        .filter((a) => a.playState === "running"),
    ).toHaveLength(0);
  });

  it("lets the details take input once their slide ends, whatever still spins inside them", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    await userEvent.click(badge("Give RSVP"));
    await settle();
    const spinner = document.createElement("span");
    wrapperOf("details").append(spinner);
    spinner.animate([{ transform: "rotate(0)" }, { transform: "rotate(1turn)" }], {
      duration: 1000,
      iterations: Infinity,
    });

    badge("See details").click();
    const [slide] = wrapperOf("details").getAnimations();
    slide!.finish();
    await settle();

    expect(getComputedStyle(wrapperOf("details")).pointerEvents).toBe("auto");
    const panels = rail();
    expect(getComputedStyle(panels).overflowX).toBe("visible");
  });

  it("keeps a quick switch back mid-slide from lifting the new slide's limits early", async () => {
    await page.viewport(1280, 900);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();

    badge("Give RSVP").click();
    const [first] = wrapperOf("rsvp").getAnimations();
    first!.pause();
    first!.currentTime = 140;
    badge("See details").click();
    const [slide] = wrapperOf("details").getAnimations();
    slide!.pause();
    slide!.currentTime = 0;
    await new Promise(requestAnimationFrame);

    expect(getComputedStyle(wrapperOf("details")).pointerEvents).toBe("none");
    const panels = rail();
    expect(getComputedStyle(panels).overflowX).toBe("clip");

    slide!.finish();
    await settle();
  });
});

describe("EventSheet — the badge", () => {
  it("gives it a 44px target on both panels, level with the close button", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();

    const close = button("Close").getBoundingClientRect();
    const give = badge("Give RSVP").getBoundingClientRect();
    expect(give.height).toBeGreaterThanOrEqual(44);
    expect(give.top + give.height / 2).toBeCloseTo(close.top + close.height / 2, 0);
    expect(give.right).toBeLessThanOrEqual(close.left);
    expect(button(/add to calendar/i).getBoundingClientRect().height).toBeGreaterThanOrEqual(44);

    await userEvent.click(badge("Give RSVP"));
    await settle();
    expect(badge("See details").getBoundingClientRect().height).toBeGreaterThanOrEqual(44);
  });

  it("is a pill, filled like the close button beside it", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    const give = badge("Give RSVP");
    const radius = Number.parseFloat(getComputedStyle(give).borderTopLeftRadius);
    expect(radius).toBeGreaterThanOrEqual(give.getBoundingClientRect().height / 2);
    expect(alphaOf(getComputedStyle(give).backgroundColor)).toBe(255);
    expect(getComputedStyle(give).backgroundColor).toBe(
      getComputedStyle(button("Close")).backgroundColor,
    );
  });

  it("brightens its hairline under a hovering pointer", async () => {
    await openOn("details");
    const give = badge("Give RSVP");
    const atRest = getComputedStyle(give).borderTopColor;
    expect(alphaOf(atRest)).toBeLessThan(255);
    await userEvent.hover(give);
    await new Promise((resolve) => setTimeout(resolve, 200));
    const hovered = getComputedStyle(give).borderTopColor;
    expect(hovered).not.toBe(atRest);
    expect(alphaOf(hovered)).toBe(255);
  });

  it("starts the content below the bar on a 320px phone", async () => {
    await page.viewport(320, 640);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    const row = bar().getBoundingClientRect();
    const first = wrapperOf("details").querySelector("dl")!.getBoundingClientRect();
    expect(first.top).toBeGreaterThanOrEqual(row.bottom);
    const sheet = dialog().getBoundingClientRect();
    expect(row.left).toBeGreaterThanOrEqual(sheet.left);
    expect(row.right).toBeLessThanOrEqual(sheet.right);
  });

  it.each([
    ["a party taller than the sheet", party],
    ["a household of one", [priya]],
  ])("does not take the second tap of a double tap straight back, for %s", async (_, members) => {
    await page.viewport(...PHONE);
    render(() => <Harness members={members} />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    const at = centre(badge("Give RSVP"));
    const [slide] = await heldOn(
      "click",
      () => mouseClick(at),
      () => wrapperOf("rsvp").getAnimations(),
    );
    const again = badge("See details");
    expect(document.elementFromPoint(at.x, at.y)?.closest("button")).toBe(again);
    await outlast(slide);
    expect(getComputedStyle(wrapperOf("rsvp")).pointerEvents).toBe("none");
    const second = await nextClick(() => mouseClick(at));
    expect(again.contains(second.target as Node)).toBe(true);
    expect(document.querySelector("dialog")?.open).toBe(true);
    slide.finish();
    await settle();
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);
  });

  it("still closes on a backdrop tap once the panels are still", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    await userEvent.click(badge("Give RSVP"));
    await settle();
    await mouseClick({ x: 10, y: 10 });
    await vi.waitFor(() => expect(document.querySelector("dialog")).toBeNull());
  });
});

const longName: EventSummary = {
  ...event,
  name: "Sangeet and Reception, Thiruvananthapuram",
};

describe("EventSheet — the bar", () => {
  afterEach(() => {
    applyPaletteToRoot(null);
    const root = document.documentElement;
    for (const name of Array.from(root.style)) {
      if (name.startsWith("--")) root.style.removeProperty(name);
    }
  });

  for (const [w, h] of [
    [390, 844],
    [320, 568],
  ] as const) {
    it(`stays put while the details scroll under it, at ${w}×${h}`, async () => {
      const shotOf = (name: string) =>
        page.screenshot({
          path: `__screenshots__/EventSheet.browser.test.tsx/bar-${w}x${h}-${name}.png`,
        });
      await page.viewport(w, h);
      render(() => <Harness event={full} members={fullParty} />);
      await userEvent.click(cardButton("Event details"));
      await settle();
      const atRest = bar().getBoundingClientRect();
      const facts = wrapperOf("details").querySelector("dl")!;
      expect(facts.getBoundingClientRect().top).toBeGreaterThanOrEqual(atRest.bottom);
      await shotOf("details");

      scroller().scrollTop = 200;
      await new Promise(requestAnimationFrame);
      expect(scroller().scrollTop).toBe(200);
      expect(bar().getBoundingClientRect().toJSON()).toEqual(atRest.toJSON());
      const under = facts.getBoundingClientRect();
      expect(under.top).toBeLessThan(atRest.top);
      expect(under.bottom).toBeGreaterThan(atRest.bottom);
      const at = { x: atRest.left + atRest.width / 2, y: atRest.top + atRest.height / 2 };
      const stack = document.elementsFromPoint(at.x, at.y);
      expect(bar().contains(stack[0]!)).toBe(true);
      expect(stack).toContain(facts);
      await shotOf("details-scrolled");

      await userEvent.click(badge("Give RSVP"));
      await settle();
      expect(bar().getBoundingClientRect().toJSON()).toEqual(atRest.toJSON());
      await shotOf("rsvp");
    });
  }

  describe.each(PALETTE_PRESET_KEYS)("on the %s scheme", (palettePreset) => {
    it("frosts the bar, and holds its words over the darkest and lightest content", async () => {
      applyPaletteToRoot({ palettePreset, headingFont: null, bodyFont: null });
      await page.viewport(390, 844);
      render(() => <Harness event={full} members={fullParty} />);
      await userEvent.click(cardButton("Event details"));
      await settle();
      const style = getComputedStyle(bar());
      expect(style.backdropFilter || style.getPropertyValue("-webkit-backdrop-filter")).toContain(
        "blur(",
      );
      const alpha = alphaOf(style.backgroundColor);
      expect(alpha).toBeGreaterThan(0);
      expect(alpha).toBeLessThan(255);

      const words = [
        { name: "title", el: title(), min: WCAG_TEXT_MIN },
        { name: "Give RSVP", el: badge("Give RSVP"), min: WCAG_TEXT_MIN },
        { name: "Close", el: button("Close"), min: WCAG_UI_MIN },
      ];
      for (const content of ["#000", "#fff"]) {
        for (const word of words) {
          const ground = groundUnder(word.el, content);
          const measured =
            contrastRatio(painted(ground, getComputedStyle(word.el).color), ground) ?? 0;
          expect({ word: word.name, content, ok: measured >= word.min, measured }).toMatchObject({
            word: word.name,
            content,
            ok: true,
          });
        }
      }

      scroller().scrollTop = 200;
      await new Promise(requestAnimationFrame);
      await page.screenshot({
        path: `__screenshots__/EventSheet.browser.test.tsx/bar-390x844-${palettePreset}-scrolled.png`,
      });
    });
  });

  const variants = [
    { label: "Give RSVP", panel: "details", closed: false, shot: "details" },
    { label: "See details", panel: "rsvp", closed: false, shot: "rsvp" },
    { label: "View your RSVP", panel: "details", closed: true, shot: "closed" },
  ] as const;
  for (const [w, h] of [
    [390, 844],
    [320, 568],
  ] as const) {
    for (const named of [event, longName]) {
      for (const variant of variants) {
        it(`shows the whole of "${named.name}" beside ${variant.label} at ${w}×${h}, the badge and the cross inside the bar`, async () => {
          await page.viewport(w, h);
          render(() => (
            <EventSheet
              event={named}
              panel={variant.panel}
              siteUrl="https://invite.test/w"
              members={[priya]}
              apiUrl="https://api.test"
              closed={variant.closed}
              replied
              onClose={() => {}}
            />
          ));
          await settle();
          const row = bar().getBoundingClientRect();
          const heading = title().getBoundingClientRect();
          const chip = badge(variant.label);
          const pill = chip.getBoundingClientRect();
          const close = button("Close").getBoundingClientRect();

          expect(heading.left).toBeGreaterThanOrEqual(row.left);
          expect(heading.right).toBeLessThanOrEqual(pill.left + 0.5);
          expect(pill.right).toBeLessThanOrEqual(close.left + 0.5);
          expect(close.right).toBeLessThanOrEqual(row.right + 0.5);
          for (const box of [heading, pill, close]) {
            expect(box.top).toBeGreaterThanOrEqual(row.top);
            expect(box.bottom).toBeLessThanOrEqual(row.bottom);
          }
          expect(chip.scrollWidth).toBeLessThanOrEqual(chip.clientWidth);
          expect(pill.height).toBeGreaterThanOrEqual(44);
          expect(close.width).toBeGreaterThanOrEqual(44);
          expect(close.height).toBeGreaterThanOrEqual(44);
          expect(title().scrollWidth).toBeLessThanOrEqual(title().clientWidth);
          expect(title().scrollHeight).toBeLessThanOrEqual(title().clientHeight);
          expect(getComputedStyle(title()).textOverflow).not.toBe("ellipsis");
          expect(getComputedStyle(title()).overflow).toBe("visible");
          expect(strandedPunctuation(title())).toEqual([]);
          expect(Number.parseFloat(getComputedStyle(scroller()).scrollPaddingTop)).toBeCloseTo(
            row.height,
            1,
          );
          const slug = named === longName ? "long" : "short";
          await page.screenshot({
            path: `__screenshots__/EventSheet.browser.test.tsx/bar-${w}x${h}-${slug}-${variant.shot}.png`,
          });
        });
      }
    }
  }

  it("wraps a long name onto more lines at 320px, and the bar grows to hold them", async () => {
    await page.viewport(320, 568);
    render(() => (
      <EventSheet
        event={longName}
        panel="details"
        siteUrl="https://invite.test/w"
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    await settle();
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const line = Number.parseFloat(getComputedStyle(title()).lineHeight);
    expect(title().getBoundingClientRect().height).toBeGreaterThan(1.5 * line);
    expect(bar().getBoundingClientRect().height).toBeGreaterThan(3.75 * rem + 1);
    const facts = wrapperOf("details").querySelector("dl")!.getBoundingClientRect();
    expect(facts.top - bar().getBoundingClientRect().bottom).toBeCloseTo(1.25 * rem, 1);
  });

  it("steps the title down a type size on a phone narrower than 380px", async () => {
    await page.viewport(390, 844);
    render(() => (
      <EventSheet
        event={longName}
        panel="details"
        siteUrl="https://invite.test/w"
        members={[priya]}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    await settle();
    const wide = Number.parseFloat(getComputedStyle(title()).fontSize);
    await page.viewport(379, 844);
    await new Promise(requestAnimationFrame);
    const narrow = Number.parseFloat(getComputedStyle(title()).fontSize);
    expect(narrow).toBeLessThan(wide);
    expect(narrow / wide).toBeGreaterThan(0.75);
  });

  it("keeps a control reached by Shift+Tab clear of the bar, however tall a long name makes it", async () => {
    await page.viewport(320, 568);
    render(() => (
      <EventSheet
        event={longName}
        panel="rsvp"
        siteUrl="https://invite.test/w"
        members={party}
        apiUrl="https://api.test"
        onClose={() => {}}
      />
    ));
    await settle();
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    expect(bar().getBoundingClientRect().height).toBeGreaterThan(3.75 * rem + 1);
    const port = scroller();
    port.scrollTop = port.scrollHeight;
    await new Promise(requestAnimationFrame);
    const save = button("Save");
    const actionBar = save.parentElement!;
    save.focus();

    const under: string[] = [];
    let above = false;
    for (let i = 0; i < 80 && !above; i++) {
      const before = port.scrollTop;
      await userEvent.tab({ shift: true });
      above = port.scrollTop < before;
      const focused = document.activeElement as HTMLElement;
      if (!focused.closest("[data-panel]") || actionBar.contains(focused)) continue;
      const gap = focused.getBoundingClientRect().top - bar().getBoundingClientRect().bottom;
      if (gap < -0.5) under.push(`${i}: ${focused.textContent} ${gap.toFixed(1)}px`);
    }
    expect(above, "Shift+Tab reached a control above the view").toBe(true);
    expect(under).toEqual([]);
    await page.screenshot({
      path: "__screenshots__/EventSheet.browser.test.tsx/bar-320x568-long-shift-tab.png",
    });
  });

  it("starts the details' facts 1.5rem under the closed notice past the deadline", async () => {
    await page.viewport(...PHONE);
    render(() => (
      <EventSheet
        event={event}
        panel="details"
        siteUrl="https://invite.test/w"
        members={[priya]}
        apiUrl="https://api.test"
        closed
        replied
        onClose={() => {}}
      />
    ));
    await settle();
    const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
    const notice = within(dialog()).getByRole("status").getBoundingClientRect();
    const facts = wrapperOf("details").querySelector("dl")!.getBoundingClientRect();
    expect(notice.top).toBeGreaterThanOrEqual(bar().getBoundingClientRect().bottom);
    expect(facts.top - notice.bottom).toBeCloseTo(1.5 * rem, 1);
  });

  it("names neither panel inside it: the badge and the bar's title say which is on screen", async () => {
    await openOn("details");
    await userEvent.click(badge("Give RSVP"));
    await settle();
    for (const panel of ["details", "rsvp"] as const) {
      expect(wrapperOf(panel).textContent).not.toMatch(/\b(Details|Respond|Your RSVP)\b/);
    }
    const spoken = title().querySelector(".sr-only")!;
    expect(spoken.textContent).toBe("Respond,");
    expect(spoken.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(title().textContent).toBe("Respond, Mehndi");
  });
});

describe("EventSheet — the badge follows a swipe", () => {
  it("is drawn at 390px on the details, mid-swipe and on the form", async () => {
    const shotOf = (name: string) =>
      page.screenshot({ path: `__screenshots__/EventSheet.browser.test.tsx/badge-${name}.png` });
    await page.viewport(390, 844);
    render(() => <Harness />);
    await userEvent.click(cardButton("Event details"));
    await settle();
    await shotOf("details");

    const start = bodyOf("details");
    const width = rail().clientWidth;
    await touchDrag(start, { x: start.x - width * 0.45, y: start.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);
    const { details, rsvp } = badgeParts();
    try {
      expect(opacityOf(details)).toBeGreaterThan(0.3);
      expect(opacityOf(details)).toBeLessThan(0.7);
      expect(opacityOf(rsvp)).toBeGreaterThan(0.3);
      expect(opacityOf(rsvp)).toBeLessThan(0.7);
      await shotOf("mid-drag");
    } finally {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await settleSwipe();
    }

    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(opacityOf(details)).toBe(0);
    expect(opacityOf(rsvp)).toBe(1);
    await shotOf("rsvp");
  });

  it.each([20, 60])(
    "moves its words through the badge with a finger held %ipx in, side by side, with no easing, and back on a cancel",
    async (dx) => {
      await openOn("details");
      const width = rail().clientWidth;
      const start = bodyOf("details");
      await touchDrag(start, { x: start.x - dx, y: start.y }, { end: "hold" });
      await new Promise(requestAnimationFrame);
      const { chip, details, rsvp } = badgeParts();
      const share = dx / width;
      const span = details.getBoundingClientRect().width;
      try {
        expect(Math.abs(-shiftOf(details) / span - share)).toBeLessThan(0.05);
        expect(Math.abs(shiftOf(rsvp) / span - (1 - share))).toBeLessThan(0.05);
        const frame = chip.firstElementChild!.getBoundingClientRect();
        const out = shownIn(details.getBoundingClientRect(), frame);
        const into = shownIn(rsvp.getBoundingClientRect(), frame);
        expect(out.width).toBeGreaterThan(0);
        expect(into.width).toBeGreaterThan(0);
        const overlap = Math.min(out.left + out.width, into.left + into.width) - into.left;
        expect(out.left).toBeLessThan(into.left);
        expect(overlap).toBeLessThanOrEqual(0.5);
        const mid = frame.top + frame.height / 2;
        expect(document.elementsFromPoint(frame.left - 1, mid)).not.toContain(details);
        expect(document.elementsFromPoint(frame.right + 1, mid)).not.toContain(rsvp);
        expect(Math.abs(opacityOf(details) - (1 - share))).toBeLessThan(0.05);
        expect(Math.abs(opacityOf(rsvp) - share)).toBeLessThan(0.05);
        expect(chip.hasAttribute("data-dragging")).toBe(true);
        expect(getComputedStyle(details).transitionProperty).toBe("none");
        expect(getComputedStyle(rsvp).transitionProperty).toBe("none");
        expect(badge("Give RSVP")).toBe(chip);
      } finally {
        await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        await settleSwipe();
      }

      expect(shiftOf(details)).toBeCloseTo(0, 1);
      expect(shiftOf(rsvp)).toBeCloseTo(span, 1);
      expect(opacityOf(details)).toBe(1);
      expect(opacityOf(rsvp)).toBe(0);
      expect(chip.hasAttribute("data-dragging")).toBe(false);
      expect(getComputedStyle(details).transitionProperty).toBe("opacity, transform");
    },
  );

  it("keeps one width on both panels, at rest and mid-drag", async () => {
    await openOn("details");
    const { chip, details, rsvp } = badgeParts();
    const atRest = chip.offsetWidth;
    expect(chip.clientWidth).toBeGreaterThanOrEqual(
      Math.max(details.offsetWidth, rsvp.offsetWidth),
    );

    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 120, y: start.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);
    try {
      expect(chip.offsetWidth).toBe(atRest);
    } finally {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await settleSwipe();
    }

    await userEvent.click(badge("Give RSVP"));
    await settleBadge();
    expect(badge("See details")).toBe(chip);
    expect(chip.offsetWidth).toBe(atRest);
  });

  it("lands the form's words when a swipe carries on, and the details' with the swipe home", async () => {
    await openOn("details");
    let start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await settleSwipe();
    const { details, rsvp } = badgeParts();
    expect(opacityOf(details)).toBe(0);
    expect(opacityOf(rsvp)).toBe(1);
    expect(badge("See details")).toBeTruthy();

    start = bodyOf("rsvp");
    await touchDrag(start, { x: start.x + 250, y: start.y }, { ms: 600 });
    await settleSwipe();
    expect(opacityOf(details)).toBe(1);
    expect(opacityOf(rsvp)).toBe(0);
    expect(badge("Give RSVP")).toBeTruthy();
  });

  it("eases its words over on a press, as the panels slide", async () => {
    await openOn("details");
    const { details, rsvp } = badgeParts();
    const easing = new Set<string>();
    const heard = (transition: TransitionEvent) => easing.add(transition.propertyName);
    for (const label of [details, rsvp]) label.addEventListener("transitionrun", heard);
    await userEvent.click(badge("Give RSVP"));
    const deadline = performance.now() + 3000;
    while (!(easing.has("opacity") && easing.has("transform"))) {
      if (performance.now() > deadline) break;
      await new Promise(requestAnimationFrame);
    }
    for (const label of [details, rsvp]) label.removeEventListener("transitionrun", heard);
    expect([...easing]).toEqual(expect.arrayContaining(["opacity", "transform"]));
    await settleBadge();
    expect(opacityOf(details)).toBe(0);
    expect(opacityOf(rsvp)).toBe(1);
  });

  it("opens on the form with the form's words already shown, not fading in", async () => {
    await page.viewport(...PHONE);
    render(() => <Harness />);
    await userEvent.click(cardButton("Respond"));
    const { details, rsvp } = badgeParts();
    expect(details.getAnimations()).toHaveLength(0);
    expect(rsvp.getAnimations()).toHaveLength(0);
    expect(opacityOf(details)).toBe(0);
    expect(opacityOf(rsvp)).toBe(1);
    expect(badge("See details")).toBeTruthy();
    await settle();
  });
});

describe("EventSheet — focus after a switch", () => {
  it("hands the bar's title focus quietly after a swipe", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await settleSwipe();

    const heading = title();
    expect(heading.textContent).toMatch(/^Respond, /);
    expect(bar().contains(heading)).toBe(true);
    expect(document.activeElement).toBe(heading);
    expect(heading.hasAttribute("data-quiet-focus")).toBe(true);
    expect(getComputedStyle(heading).outlineStyle).toBe("none");
  });

  it("keeps the ring for a key press on the badge, and drops it only where the mark is", async () => {
    await openOn("details");
    badge("Give RSVP").focus();
    await userEvent.keyboard("{Enter}");
    await settle();

    const heading = title();
    expect(heading.textContent).toMatch(/^Respond, /);
    expect(document.activeElement).toBe(heading);
    expect(heading.hasAttribute("data-quiet-focus")).toBe(false);
    expect(heading.matches(":focus-visible")).toBe(true);
    expect(getComputedStyle(heading).outlineStyle).toBe("solid");
    expect(heading.checkVisibility()).toBe(true);
    const box = heading.getBoundingClientRect();
    const row = bar().getBoundingClientRect();
    expect(box.top).toBeGreaterThanOrEqual(row.top);
    expect(box.bottom).toBeLessThanOrEqual(row.bottom);

    heading.setAttribute("data-quiet-focus", "");
    expect(getComputedStyle(heading).outlineStyle).toBe("none");
  });

  it("clears the mark once the title loses focus", async () => {
    await openOn("details");
    await userEvent.click(badge("Give RSVP"));
    await settle();
    const heading = title();
    expect(heading.hasAttribute("data-quiet-focus")).toBe(true);

    button("Close").focus();
    expect(heading.hasAttribute("data-quiet-focus")).toBe(false);
  });

  it("drops a text selection as a drag begins, and selects nothing while it runs", async () => {
    await openOn("details");
    const day = wrapperOf("details").querySelector("dl p")!;
    getSelection()!.selectAllChildren(day);
    expect(getSelection()!.isCollapsed).toBe(false);

    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 120, y: start.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);
    try {
      expect(getSelection()!.isCollapsed).toBe(true);
      expect(getComputedStyle(rail()).userSelect).toBe("none");
      for (const el of [rail(), title()]) {
        expect(getComputedStyle(el).getPropertyValue("-webkit-tap-highlight-color")).toBe(
          "rgba(0, 0, 0, 0)",
        );
      }
    } finally {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
      await settleSwipe();
    }
    expect(getComputedStyle(rail()).userSelect).not.toBe("none");
  });
});

interface Point {
  x: number;
  y: number;
}

function centre(el: Element): Point {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function toTop(p: Point): Point {
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame) return p;
  const scale = frame.width / window.innerWidth;
  return { x: frame.left + p.x * scale, y: frame.top + p.y * scale };
}

async function mouseClick(p: Point) {
  const { x, y } = toTop(p);
  const session = cdp();
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    x,
    y,
    button: "left",
    clickCount: 1,
  });
}

let lastTouchStamp = 0;

function touchClock(): number {
  return Math.max(Date.now() / 1000, lastTouchStamp + 0.02);
}

async function touchDrag(
  from: Point,
  to: Point,
  {
    ms = 300,
    steps = 10,
    end = "lift",
  }: { ms?: number; steps?: number; end?: "lift" | "cancel" | "hold" } = {},
) {
  const session = cdp();
  const t0 = touchClock();
  lastTouchStamp = t0 + ms / 1000 + 0.01;
  const point = (p: Point) => ({ ...toTop(p), id: 1 });
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [point(from)],
    timestamp: t0,
  });
  for (let i = 1; i <= steps; i++) {
    const f = i / steps;
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [point({ x: from.x + (to.x - from.x) * f, y: from.y + (to.y - from.y) * f })],
      timestamp: t0 + (ms / 1000) * f,
    });
  }
  if (end === "hold") return;
  await session.send("Input.dispatchTouchEvent", {
    type: end === "lift" ? "touchEnd" : "touchCancel",
    touchPoints: [],
    timestamp: t0 + ms / 1000 + 0.01,
  });
}

async function mouseDrag(from: Point, to: Point) {
  const session = cdp();
  const a = toTop(from);
  const b = toTop(to);
  await session.send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...a,
    button: "left",
    clickCount: 1,
  });
  for (let i = 1; i <= 10; i++) {
    const f = i / 10;
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: a.x + (b.x - a.x) * f,
      y: a.y + (b.y - a.y) * f,
      button: "left",
      buttons: 1,
    });
  }
  await session.send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...b,
    button: "left",
    clickCount: 1,
  });
}

function bodyOf(panel: EventPanel): Point {
  const first = wrapperOf(panel).querySelector(panel === "details" ? "dl p" : "legend")!;
  const line = first.getBoundingClientRect();
  const across = wrapperOf(panel).getBoundingClientRect();
  return { x: across.left + across.width / 2, y: line.top + line.height / 2 };
}

async function settleSwipe() {
  await new Promise(requestAnimationFrame);
  const deadline = performance.now() + 3000;
  while (rail().hasAttribute("data-settling")) {
    if (performance.now() > deadline) throw new Error("the swipe never settled");
    await new Promise(requestAnimationFrame);
  }
  await settle();
}

async function openOn(panel: EventPanel, members?: FamilyMember[]) {
  await page.viewport(...PHONE);
  render(() => <Harness members={members} />);
  await userEvent.click(cardButton(panel === "details" ? "Event details" : "Respond"));
  await settle();
}

async function openOnWide(panel: EventPanel, members?: FamilyMember[]) {
  await page.viewport(1280, 800);
  render(() => <Harness members={members} />);
  await userEvent.click(cardButton(panel === "details" ? "Event details" : "Respond"));
  await settle();
}

async function framesOf(el: HTMLElement): Promise<{ t: number; x: number }[]> {
  const frames: { t: number; x: number }[] = [];
  await new Promise(requestAnimationFrame);
  const deadline = performance.now() + 3000;
  while (rail().hasAttribute("data-settling") && performance.now() < deadline) {
    const t = await new Promise<number>(requestAnimationFrame);
    frames.push({ t, x: shiftOf(el) });
  }
  return frames;
}

async function liftAfterRest(ms = 150) {
  await new Promise((resolve) => setTimeout(resolve, ms));
  const t = Math.max(touchClock(), lastTouchStamp + ms / 1000);
  lastTouchStamp = t;
  await cdp().send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
    timestamp: t,
  });
}

async function tapAt(at: Point, jitter = 0) {
  const session = cdp();
  const p = toTop(at);
  const t0 = touchClock();
  lastTouchStamp = t0 + 0.05;
  await session.send("Input.dispatchTouchEvent", {
    type: "touchStart",
    touchPoints: [{ ...p, id: 1 }],
    timestamp: t0,
  });
  if (jitter) {
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: p.x + jitter, y: p.y, id: 1 }],
      timestamp: t0 + 0.02,
    });
  }
  await session.send("Input.dispatchTouchEvent", {
    type: "touchEnd",
    touchPoints: [],
    timestamp: t0 + 0.05,
  });
}

async function tapOnTheClock(at: Point) {
  while (Date.now() / 1000 < lastTouchStamp + 0.02) await new Promise(requestAnimationFrame);
  const session = cdp();
  const touchPoints = [{ ...toTop(at), id: 1 }];
  await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints });
  await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  lastTouchStamp = Date.now() / 1000;
}

async function holdSettle(release: () => Promise<void>) {
  const held = await heldOn("pointerup", release, () =>
    dialog()
      .getAnimations({ subtree: true })
      .filter((a) => a instanceof CSSTransition),
  );
  expect(rail().hasAttribute("data-settling")).toBe(true);
  for (const animation of held) animation.currentTime = 60;
  const letGo = () => {
    for (const animation of held) if (animation.playState === "paused") animation.play();
  };
  return { held, letGo };
}

function moving(el: Element): Animation[] {
  return el.getAnimations().filter((a) => a.playState === "running");
}

describe("EventSheet — swiping between the panels", () => {
  it("keeps the panel under the finger following it when it arrived by a swipe", async () => {
    await openOn("details");
    let start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);

    start = bodyOf("rsvp");
    const form = wrapperOf("rsvp");
    const replayed: string[] = [];
    const heard = (animation: AnimationEvent) => {
      if (animation.target === form) replayed.push(animation.animationName);
    };
    form.addEventListener("animationstart", heard);
    await touchDrag(start, { x: start.x + 60, y: start.y }, { steps: 2, end: "hold" });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    form.removeEventListener("animationstart", heard);
    expect(replayed).toEqual([]);
    expect(form.style.transform).toBe("translateX(60px)");
    expect(moving(form)).toEqual([]);
    expect(getComputedStyle(form).opacity).toBe("1");
    expect(form.getBoundingClientRect().left - scroller().getBoundingClientRect().left).toBeCloseTo(
      60 + Number.parseFloat(getComputedStyle(scroller()).paddingLeft),
      0,
    );

    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await settleSwipe();
  });

  it("draws the details level with the top of a scrolled form, clipped at its sides", async () => {
    await openOn("rsvp", party);
    const restTop = wrapperOf("rsvp").getBoundingClientRect().top;
    scroller().scrollTop = 200;
    const start = bodyOf("rsvp");
    const from = { x: start.x, y: scroller().getBoundingClientRect().top + 200 };
    await touchDrag(from, { x: from.x + 100, y: from.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);

    const details = wrapperOf("details");
    expect(details.hidden).toBe(false);
    expect(details.inert).toBe(true);
    expect(details.getBoundingClientRect().top).toBeCloseTo(restTop, 0);
    expect(details.style.transform).toBe(`translateX(${100 - rail().clientWidth}px)`);
    expect(getComputedStyle(rail()).overflowX).toBe("clip");
    expect(details.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      bar().getBoundingClientRect().bottom,
    );

    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await settleSwipe();
    expect(getComputedStyle(rail()).overflowX).not.toBe("clip");
  });

  it("springs a released panel to rest rather than snapping it", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 60, y: start.y }, { ms: 1000 });
    const frames = await framesOf(wrapperOf("details"));
    const between = frames.filter((f) => f.x < -1);
    expect(between.length).toBeGreaterThan(2);
    for (let i = 1; i < frames.length; i++) {
      expect(frames[i]!.x).toBeGreaterThanOrEqual(frames[i - 1]!.x - 0.5);
      expect(frames[i]!.x).toBeLessThanOrEqual(0.5);
    }
    await settleSwipe();
    expect(wrapperOf("details").style.transform).toBe("");
  });

  it("follows the first finger only, and settles cleanly when a second joins it", async () => {
    await openOn("details");
    const start = bodyOf("details");
    const session = cdp();
    const t0 = touchClock();
    lastTouchStamp = t0 + 1;
    const one = (x: number) => toTop({ x, y: start.y });
    const two = toTop({ x: start.x, y: start.y + 120 });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ ...one(start.x), id: 1 }],
      timestamp: t0,
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ ...one(start.x - 80), id: 1 }],
      timestamp: t0 + 0.4,
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { ...one(start.x - 80), id: 1 },
        { ...two, id: 2 },
      ],
      timestamp: t0 + 0.5,
    });
    await session.send("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [
        { ...one(start.x - 90), id: 1 },
        { x: two.x - 200, y: two.y, id: 2 },
      ],
      timestamp: t0 + 0.9,
    });
    await new Promise(requestAnimationFrame);
    expect(wrapperOf("details").style.transform).toBe("translateX(-90px)");
    await session.send("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
      timestamp: t0 + 1,
    });
    await settleSwipe();

    expect(wrapperOf("details").hidden).not.toBe(wrapperOf("rsvp").hidden);
    expect(wrapperOf("details").style.transform).toBe("");
    expect(wrapperOf("rsvp").style.transform).toBe("");
  });

  it("stands down from the start when it opens on a pinch-zoomed page", async () => {
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "scale", { configurable: true, get: () => 2 });
    try {
      await openOn("details");
      expect(getComputedStyle(rail()).touchAction).toBe("auto");
    } finally {
      delete (viewport as unknown as { scale?: number }).scale;
      viewport.dispatchEvent(new Event("resize"));
      await settle();
    }
  });

  it("stands down while the guest has pinch-zoomed in, leaving the drag to pan the view", async () => {
    await openOn("details");
    const viewport = window.visualViewport!;
    Object.defineProperty(viewport, "scale", { configurable: true, get: () => 2 });
    try {
      viewport.dispatchEvent(new Event("resize"));
      await new Promise(requestAnimationFrame);
      expect(getComputedStyle(rail()).touchAction).toBe("auto");

      const start = bodyOf("details");
      await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
      await settleSwipe();
      expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
      await userEvent.click(badge("Give RSVP"));
      expect(wrapperOf("rsvp").hidden).toBe(false);
    } finally {
      delete (viewport as unknown as { scale?: number }).scale;
      viewport.dispatchEvent(new Event("resize"));
      await settle();
    }
  });

  it("draws the form in beside the details under the finger, inert until it lands", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 120, y: start.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);

    const details = wrapperOf("details");
    const form = wrapperOf("rsvp");
    expect(details.style.transform).toBe("translateX(-120px)");
    expect(form.hidden).toBe(false);
    expect(form.inert).toBe(true);
    const offset = form.getBoundingClientRect().left - details.getBoundingClientRect().left;
    expect(offset).toBeCloseTo(details.parentElement!.clientWidth, 0);

    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await settleSwipe();
  });

  it("carries on to the form past a third of the way, with focus on its title at the top", async () => {
    await openOn("details");
    const start = bodyOf("details");
    scroller().scrollTop = 40;
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await settleSwipe();

    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);
    expect(document.activeElement?.textContent).toContain("Respond");
    expect(scroller().scrollTop).toBe(0);
    expect(wrapperOf("rsvp").style.transform).toBe("");
    expect(wrapperOf("rsvp").inert).toBe(false);
    expect(wrapperOf("rsvp").className).not.toContain("absolute");
  });

  it("carries on after a quick flick that is short of a third", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 60, y: start.y }, { ms: 80, steps: 4 });
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
  });

  it("springs back from a short drag, and leaves no trace of it", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 20, y: start.y }, { ms: 1000 });
    await settleSwipe();

    expect(wrapperOf("details").hidden).toBe(false);
    expect(wrapperOf("details").style.transform).toBe("");
    expect(wrapperOf("rsvp").hidden).toBe(true);
    await userEvent.click(badge("Give RSVP"));
    expect(wrapperOf("rsvp").className).toContain("animate-panel-from-end");
    await settle();
  });

  it("springs back when the finger rests before it lifts, however fast it moved", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 80, y: start.y }, { ms: 60, steps: 3, end: "hold" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await settleSwipe();
    expect(wrapperOf("details").hidden).toBe(false);
    expect(wrapperOf("rsvp").hidden).toBe(true);
  });

  it("springs back when the touch is cancelled mid-drag", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600, end: "cancel" });
    await settleSwipe();

    expect(wrapperOf("details").hidden).toBe(false);
    expect(wrapperOf("details").style.transform).toBe("");
    expect(wrapperOf("rsvp").hidden).toBe(true);
  });

  it("gives a little under a pull toward the side with no panel, and draws nothing in", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x + 80, y: start.y }, { end: "hold" });
    await new Promise(requestAnimationFrame);
    try {
      const pulled = shiftOf(wrapperOf("details"));
      expect(pulled).toBeGreaterThan(0);
      expect(pulled).toBeLessThan(80);
      expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
      expect(getComputedStyle(rail()).overflowX).toBe("clip");
      expect(badgeParts().chip.style.getPropertyValue("--badge-progress")).toBe("0");

      const session = cdp();
      const back = toTop({ x: start.x - 40, y: start.y });
      await session.send("Input.dispatchTouchEvent", {
        type: "touchMove",
        touchPoints: [{ ...back, id: 1 }],
      });
      await new Promise(requestAnimationFrame);
      expect(shiftOf(wrapperOf("details"))).toBe(0);
    } finally {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await settleSwipe();
    }
    expect(wrapperOf("details").style.transform).toBe("");
    expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
  });

  it("springs a pull toward the side with no panel back to rest", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x + 120, y: start.y }, { ms: 300 });
    const frames = await framesOf(wrapperOf("details"));
    expect(frames.filter((f) => f.x > 1).length).toBeGreaterThan(1);
    await settleSwipe();
    expect(wrapperOf("details").style.transform).toBe("");
    expect(wrapperOf("details").hidden).toBe(false);
  });

  it("leaves a vertical drag to the browser's scroll", async () => {
    await openOn("rsvp", party);
    const start = bodyOf("rsvp");
    await touchDrag({ x: start.x, y: start.y + 300 }, { x: start.x - 20, y: start.y }, { ms: 300 });
    await settleSwipe();
    expect(scroller().scrollTop).toBeGreaterThan(0);
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(dialog().querySelector('[data-panel="details"]')).toBeNull();
  });

  it("ignores a mouse drag, which is text selection on a desktop", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await mouseDrag(start, { x: start.x - 250, y: start.y });
    await settleSwipe();
    expect(wrapperOf("details").hidden).toBe(false);
    expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
  });

  it("does not leave the form while a reply is saving", async () => {
    let release!: () => void;
    const original = window.fetch;
    window.fetch = () =>
      new Promise<Response>((resolve) => {
        release = () => resolve(new Response(JSON.stringify({ error: "boom" }), { status: 500 }));
      });
    try {
      await openOn("rsvp");
      await userEvent.click(within(dialog()).getByText("Attending"));
      await userEvent.click(button("Save"));
      expect(badge("See details").disabled).toBe(true);

      const start = bodyOf("rsvp");
      await touchDrag(start, { x: start.x + 250, y: start.y }, { ms: 600 });
      await settleSwipe();
      expect(wrapperOf("rsvp").hidden).toBe(false);
      expect(dialog().querySelector('[data-panel="details"]')).toBeNull();
    } finally {
      release?.();
      window.fetch = original;
      await settle();
    }
  });

  it("offers no swipe into the form past the deadline to a household with no reply", async () => {
    await page.viewport(...PHONE);
    render(() => (
      <EventSheet
        event={event}
        panel="details"
        siteUrl="https://invite.test/w"
        members={[priya]}
        apiUrl="https://api.test"
        closed
        onClose={() => {}}
      />
    ));
    await settle();
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await settleSwipe();
    expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
    expect(wrapperOf("details").style.transform).toBe("");
  });

  it("settles at once under reduced motion", async () => {
    await emulate({ reducedMotion: "reduce" });
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - 250, y: start.y }, { ms: 600 });
    await new Promise(requestAnimationFrame);
    await new Promise(requestAnimationFrame);
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);
  });
});

describe("EventSheet — the swipe's physics", () => {
  const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("damps a drag past the form's rest, keeps the badge inside its rests, and springs in", async () => {
    await openOnWide("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - width - 120, y: start.y }, { ms: 800, end: "hold" });
    await new Promise(requestAnimationFrame);
    let held = 0;
    try {
      held = shiftOf(wrapperOf("rsvp"));
      expect(held).toBeLessThan(0);
      expect(held).toBeGreaterThan(-120);
      const progress = Number(badgeParts().chip.style.getPropertyValue("--badge-progress"));
      expect(progress).toBeGreaterThanOrEqual(0);
      expect(progress).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: "__screenshots__/EventSheet.browser.test.tsx/band-past-the-form.png",
      });
    } finally {
      await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const frames = await framesOf(wrapperOf("rsvp"));
    expect(frames.some((f) => f.x < -1 && f.x > held + 1)).toBe(true);
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);
  });

  it("carries a flick's speed into the settle", async () => {
    async function timeTo80(lift: "flick" | "rest") {
      await openOn("details");
      const width = rail().clientWidth;
      const start = bodyOf("details");
      const to = { x: start.x - width * 0.4, y: start.y };
      if (lift === "flick") {
        await touchDrag(start, to, { ms: 40, steps: 8 });
      } else {
        await touchDrag(start, to, { ms: 300, end: "hold" });
        await sleep(150);
        await cdp().send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      }
      const frames = await framesOf(wrapperOf("rsvp"));
      await settleSwipe();
      expect(wrapperOf("rsvp").hidden).toBe(false);
      cleanup();
      const near = frames.find((f) => Math.abs(f.x) <= width * 0.6 * 0.2)!;
      return near.t - frames[0]!.t;
    }
    const flicked = await timeTo80("flick");
    const rested = await timeTo80("rest");
    expect(flicked + 16).toBeLessThanOrEqual(rested);
  });

  function transitionOn(held: Animation[], el: Element, property: string): Animation {
    const found = held.find(
      (a) =>
        a instanceof CSSTransition &&
        a.transitionProperty === property &&
        a.effect instanceof KeyframeEffect &&
        a.effect.target === el,
    );
    if (!found) throw new Error(`no ${property} transition started`);
    return found;
  }

  async function flickAndHold() {
    await openOn("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    const to = { x: start.x - width * 0.4, y: start.y };
    const ms = 40;
    const steps = 8;
    const { held, letGo } = await holdSettle(() => touchDrag(start, to, { ms, steps }));
    const released = velocityOf([
      ...Array.from({ length: steps + 1 }, (_, i) => ({
        x: start.x + ((to.x - start.x) * i) / steps,
        t: (ms * i) / steps,
      })),
      { x: to.x, t: ms + 10 },
    ]);
    expect(released).toBeLessThan(-1);
    const lead = wrapperOf("details");
    const slide = transitionOn(held, lead, "transform");
    return { width, offset: to.x - start.x, released, lead, slide, held, letGo };
  }

  function firstFrameOf(lead: HTMLElement, slide: Animation) {
    slide.currentTime = 0;
    const leftAt = shiftOf(lead);
    slide.currentTime = 4;
    return { leftAt, speed: (shiftOf(lead) - leftAt) / 4 };
  }

  it("leaves the finger at the speed it had: the settle's first frame moves at the release speed", async () => {
    const { offset, released, lead, slide, letGo } = await flickAndHold();
    expect(getComputedStyle(lead).transitionTimingFunction).toMatch(/^linear\(/);
    const { leftAt, speed } = firstFrameOf(lead, slide);
    expect(leftAt).toBeCloseTo(offset, 0);
    expect(Math.abs(speed - released)).toBeLessThan(Math.abs(released) * 0.1);

    letGo();
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
  });

  it("carries the badge's words on the panels' own time and curve through a settle", async () => {
    const { width, lead, slide, held, letGo } = await flickAndHold();
    const words = badgeParts().rsvp;
    const fade = transitionOn(held, words, "opacity");
    try {
      const panels = getComputedStyle(lead);
      const label = getComputedStyle(words);
      expect(label.transitionTimingFunction).toBe(
        `${panels.transitionTimingFunction}, ${panels.transitionTimingFunction}`,
      );
      expect(label.transitionDuration).toBe(
        `${panels.transitionDuration}, ${panels.transitionDuration}`,
      );
      for (const at of [10, 40, 80, 160]) {
        slide.currentTime = at;
        fade.currentTime = at;
        expect(Math.abs(opacityOf(words) + shiftOf(lead) / width)).toBeLessThan(0.05);
      }
    } finally {
      letGo();
    }
    await settleSwipe();
    expect(opacityOf(words)).toBe(1);
  });

  it("settles on a cubic-bezier at the release speed where the engine reads no linear()", async () => {
    const supports = vi.spyOn(CSS, "supports").mockReturnValue(false);
    try {
      const { offset, released, lead, slide, letGo } = await flickAndHold();
      expect(supports).toHaveBeenCalledWith("transition-timing-function", "linear(0, 1)");
      expect(getComputedStyle(lead).transitionTimingFunction).toMatch(/^cubic-bezier\(/);
      const { leftAt, speed } = firstFrameOf(lead, slide);
      expect(leftAt).toBeCloseTo(offset, 0);
      expect(Math.abs(speed - released)).toBeLessThan(Math.abs(released) * 0.1);
      letGo();
      await settleSwipe();
      expect(wrapperOf("rsvp").hidden).toBe(false);
      expect(wrapperOf("details").hidden).toBe(true);
    } finally {
      supports.mockRestore();
    }
  });

  it("catches a settling panel without pressing what was under the finger", async () => {
    await openOn("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await holdSettle(() => touchDrag(start, { x: start.x - width * 0.2, y: start.y }, { ms: 600 }));

    const target = within(wrapperOf("details")).getAllByRole("button")[0]!;
    let pressed = 0;
    const press = () => pressed++;
    target.addEventListener("click", press);
    const seen: MouseEvent[] = [];
    const watch = (e: MouseEvent) => seen.push(e);
    window.addEventListener("click", watch, true);
    try {
      await nextClick(() => tapAt(centre(target), 2));
      expect(pressed).toBe(0);
      expect(seen).toHaveLength(1);
      expect(seen[0]!.defaultPrevented).toBe(true);
    } finally {
      target.removeEventListener("click", press);
      window.removeEventListener("click", watch, true);
    }
    await settleSwipe();
    expect(wrapperOf("details").style.transform).toBe("");
    expect(wrapperOf("details").hidden).toBe(false);
  });

  it("hands a caught panel to the finger, and the next tap after it lands", async () => {
    await openOn("details", party);
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await holdSettle(() => touchDrag(start, { x: start.x - width * 0.2, y: start.y }, { ms: 600 }));
    const at = { x: start.x - width * 0.1, y: start.y };
    await touchDrag(at, { x: at.x - width * 0.35, y: at.y }, { ms: 400 });
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);

    await sleep(350);
    const control = within(wrapperOf("rsvp")).getAllByRole("button")[0]!;
    let pressed = 0;
    const press = () => pressed++;
    control.addEventListener("click", press);
    try {
      await nextClick(() => tapAt(centre(control)));
      expect(pressed).toBe(1);
    } finally {
      control.removeEventListener("click", press);
    }
  });

  it("swallows nothing after a catch that became a drag, so the next tap goes through", async () => {
    await openOn("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await holdSettle(() => touchDrag(start, { x: start.x - width * 0.2, y: start.y }, { ms: 600 }));
    const at = { x: start.x - width * 0.1, y: start.y };
    await touchDrag(at, { x: at.x + width * 0.4, y: at.y }, { ms: 200, end: "hold" });
    await liftAfterRest();
    const seen: MouseEvent[] = [];
    const watch = (e: MouseEvent) => seen.push(e);
    window.addEventListener("click", watch, true);
    try {
      await nextClick(() => tapAt(bodyOf("details")));
      expect(seen).toHaveLength(1);
      expect(seen[0]!.defaultPrevented).toBe(false);
    } finally {
      window.removeEventListener("click", watch, true);
    }
    await settleSwipe();
  });

  it("lets a committed swipe land when a scroll starts on it mid-settle", async () => {
    await openOn("details", party);
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await holdSettle(() => touchDrag(start, { x: start.x - width * 0.5, y: start.y }, { ms: 600 }));
    const at = { x: start.x - width * 0.3, y: start.y + 150 };
    await touchDrag(at, { x: at.x, y: at.y - 200 }, { ms: 200 });
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("details").hidden).toBe(true);
  });

  it("holds a fast flick at the form's rest rather than past it", async () => {
    await openOn("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x - width * 0.6, y: start.y }, { ms: 30, steps: 6 });
    const frames = await framesOf(wrapperOf("rsvp"));
    expect(frames.length).toBeGreaterThan(1);
    for (const f of frames) expect(f.x).toBeGreaterThanOrEqual(-0.5);
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
  });

  it("closed mid-settle, hands focus back to the card button that opened it", async () => {
    await openOn("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    const { letGo } = await holdSettle(() =>
      touchDrag(start, { x: start.x - width * 0.5, y: start.y }, { ms: 600 }),
    );
    window.addEventListener("keydown", letGo, { once: true });
    await userEvent.keyboard("{Escape}");
    const deadline = performance.now() + 3000;
    while (document.querySelector("dialog") && performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
    }
    expect(document.querySelector("dialog")).toBeNull();
    expect(document.activeElement).toBe(cardButton("Event details"));
  });

  it("lets a tap during a pull's spring back through, and does not catch it", async () => {
    await openOn("details");
    const start = bodyOf("details");
    await touchDrag(start, { x: start.x + 120, y: start.y }, { ms: 300, end: "hold" });
    const { letGo } = await holdSettle(() => liftAfterRest());
    const seen: MouseEvent[] = [];
    const watch = (e: MouseEvent) => seen.push(e);
    window.addEventListener("click", watch, true);
    try {
      await nextClick(() => tapAt(bodyOf("details")));
      expect(seen).toHaveLength(1);
      expect(seen[0]!.defaultPrevented).toBe(false);
    } finally {
      window.removeEventListener("click", watch, true);
    }
    letGo();
    await settleSwipe();
    expect(wrapperOf("details").style.transform).toBe("");
  });

  it("ignores a tap on the badge while a pull springs back", async () => {
    await openOn("details");
    const start = bodyOf("details");
    const { letGo } = await holdSettle(() =>
      touchDrag(start, { x: start.x + 120, y: start.y }, { ms: 300 }),
    );
    const give = badge("Give RSVP");
    const tap = await nextClick(() => tapOnTheClock(centre(give)));
    expect(give.contains(tap.target as Node)).toBe(true);
    letGo();
    await settleSwipe();
    await settle();
    expect(wrapperOf("details").hidden).toBe(false);
    expect(dialog().querySelector('[data-panel="rsvp"]')).toBeNull();
  });

  it("does not catch a swipe springing in from past the form's rest", async () => {
    await openOnWide("details");
    const width = rail().clientWidth;
    const start = bodyOf("details");
    const { letGo } = await holdSettle(() =>
      touchDrag(start, { x: start.x - width - 120, y: start.y }, { ms: 800 }),
    );
    const seen: MouseEvent[] = [];
    const watch = (e: MouseEvent) => seen.push(e);
    window.addEventListener("click", watch, true);
    try {
      await nextClick(() => tapAt(bodyOf("rsvp")));
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((e) => !e.defaultPrevented)).toBe(true);
    } finally {
      window.removeEventListener("click", watch, true);
    }
    letGo();
    await settleSwipe();
    expect(wrapperOf("rsvp").hidden).toBe(false);
    expect(wrapperOf("rsvp").style.transform).toBe("");
  });
});

const sparse: EventSummary = {
  ...event,
  id: "event-sparse",
  name: "Tea",
  description: "",
  address: null,
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
};

const full: EventSummary = {
  ...event,
  id: "event-full",
  name: "Sangeet",
  description:
    "An evening of music and dance with both families. The band starts at seven; " +
    "dinner is served from eight, and the dance floor stays open until late.\n\n" +
    "Parking is on the street and in the school car park opposite. The hall has " +
    "step-free access from the side entrance on Banksia Lane.",
  endAt: "2026-09-19T01:00:00+10:00",
  address: "Strathfield Town Hall, 65 Homebush Road, Strathfield NSW 2135",
  mapsUrl: "https://maps.google.com/?q=Strathfield+Town+Hall",
  dressCodeDescription: "Jewel tones — emerald, sapphire, ruby. Comfortable shoes for dancing.",
  dressCodePalette: [
    { name: "Emerald", color: "#1f7a4d" },
    { name: "Sapphire", color: "#1f4e9c" },
    { name: "Ruby", color: "#9b1b30" },
    { name: "Gold", color: "#c9a227" },
    { name: "Plum", color: "#5e2a5c" },
    { name: "Ivory", color: "#f4efe1" },
  ],
  pinterestUrl: "https://www.pinterest.com/cireweddings/sangeet-moodboard/",
};

const fullParty: FamilyMember[] = [
  ...["Asha", "Ravi", "Meera", "Dev"].map((firstName, i) => ({
    guestId: `guest-full-${i}`,
    firstName,
    lastName: "Sharma",
    nickname: null,
    eventIds: ["event-full"],
  })),
  { guestId: "guest-full-x", firstName: "Nani", lastName: "Sharma", nickname: null, eventIds: [] },
];

const fixtures = [
  { name: "sparse", event: sparse, members: [{ ...priya, eventIds: ["event-sparse"] }] },
  { name: "full", event: full, members: fullParty },
];

const viewports = [
  { name: "phone", size: [390, 844] as const, height: 0.7 * 844 },
  { name: "desktop", size: [1280, 800] as const, height: 640 },
  { name: "short-desktop", size: [1280, 720] as const, height: 0.85 * 720 },
];

function watchHeight() {
  const seen = new Set<number>();
  let on = true;
  const read = () => {
    if (!on) return;
    seen.add(Number.parseFloat(getComputedStyle(dialog()).height));
    requestAnimationFrame(read);
  };
  read();
  return () => {
    on = false;
    return [...seen];
  };
}

function shot(name: string) {
  return page.screenshot({
    path: `__screenshots__/EventSheet.browser.test.tsx/height-${name}.png`,
  });
}

async function swipeFrom(panel: EventPanel) {
  const start = bodyOf(panel);
  const dx = panel === "details" ? -250 : 250;
  await touchDrag(start, { x: start.x + dx, y: start.y }, { ms: 600 });
  await settleSwipe();
  expect(wrapperOf(panel).hidden).toBe(true);
}

describe("EventSheet — one height for both panels", () => {
  for (const vp of viewports) {
    for (const fx of fixtures) {
      it(`keeps one height on a ${fx.name} event at ${vp.size.join("×")}, by badge and by swipe`, async () => {
        await page.viewport(vp.size[0], vp.size[1]);
        const heights: Record<string, number[]> = {};

        const first = render(() => <Harness event={fx.event} members={fx.members} />);
        await userEvent.click(cardButton("Event details"));
        await settle();
        let stop = watchHeight();
        const dl = wrapperOf("details").querySelector("dl")!.getBoundingClientRect();
        const underBar = dl.top - bar().getBoundingClientRect().bottom;
        await shot(`${vp.name}-${fx.name}-details`);
        await userEvent.click(badge("Give RSVP"));
        await settle();
        await shot(`${vp.name}-${fx.name}-rsvp`);
        await userEvent.click(badge("See details"));
        await settle();
        await swipeFrom("details");
        await swipeFrom("rsvp");
        heights.fromDetails = stop();
        first.unmount();
        document.documentElement.style.overflow = "";
        document.documentElement.style.scrollbarGutter = "";

        render(() => <Harness event={fx.event} members={fx.members} />);
        await userEvent.click(cardButton("Respond"));
        await settle();
        stop = watchHeight();
        await userEvent.click(within(dialog()).getAllByText("Attending")[0]!);
        await settle();
        expect(dialog().querySelector('[data-panel="details"]')).toBeNull();
        const actionBar = button("Save").parentElement as HTMLElement;
        const gap =
          scroller().getBoundingClientRect().bottom - actionBar.getBoundingClientRect().bottom;
        await shot(`${vp.name}-${fx.name}-rsvp-attending`);
        await swipeFrom("rsvp");
        await userEvent.click(badge("Give RSVP"));
        await settle();
        heights.fromForm = stop();

        expect(heights.fromDetails).toHaveLength(1);
        expect(heights.fromForm).toEqual(heights.fromDetails);
        expect(Math.abs(heights.fromDetails[0]! - vp.height)).toBeLessThan(1);
        expect(Math.abs(gap)).toBeLessThan(1);
        const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
        expect(underBar).toBeCloseTo(1.25 * rem, 1);
      });
    }
  }
});

describe("EventSheet — a full event inside the sheet", () => {
  for (const vp of viewports) {
    it(`scrolls both panels to their ends cleanly at ${vp.size.join("×")}`, async () => {
      await page.viewport(vp.size[0], vp.size[1]);
      render(() => <Harness event={full} members={fullParty} />);
      await userEvent.click(cardButton("Event details"));
      await settle();
      const rem = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);

      expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight);
      scroller().scrollTop = scroller().scrollHeight;
      await new Promise(requestAnimationFrame);
      const last = wrapperOf("details").lastElementChild!.getBoundingClientRect();
      const foot = scroller().getBoundingClientRect().bottom - last.bottom;
      expect(Math.abs(foot - 2.5 * rem)).toBeLessThan(1);
      await shot(`${vp.name}-full-details-end`);

      await userEvent.click(badge("Give RSVP"));
      await settle();
      expect(scroller().scrollHeight).toBeGreaterThan(scroller().clientHeight);
      scroller().scrollTop = scroller().scrollHeight;
      await new Promise(requestAnimationFrame);
      const guests = wrapperOf("rsvp").querySelectorAll("form fieldset");
      const actionBar = button("Save").parentElement!.getBoundingClientRect();
      expect(guests[guests.length - 1]!.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        actionBar.top,
      );
      expect(Math.abs(scroller().getBoundingClientRect().bottom - actionBar.bottom)).toBeLessThan(
        1,
      );
      await shot(`${vp.name}-full-rsvp-end`);
    });
  }
});

function barOf(panel: HTMLElement): HTMLElement {
  const save = [...panel.querySelectorAll("button")].find((b) => b.textContent === "Save");
  return save!.parentElement as HTMLElement;
}

describe("EventSheet — the form a swipe draws in", () => {
  const cases = [
    { from: "a short details panel at its top", event: sparse, scroll: 0 },
    { from: "a long details panel scrolled down", event: full, scroll: 200 },
  ];
  for (const c of cases) {
    it(`seats its action bar on the sheet's bottom edge mid-drag, from ${c.from}`, async () => {
      await page.viewport(390, 844);
      render(() => <Harness event={c.event} members={[{ ...priya, eventIds: [c.event.id] }]} />);
      await userEvent.click(cardButton("Event details"));
      await settle();
      scroller().scrollTop = c.scroll;
      expect(scroller().scrollTop).toBe(c.scroll);
      const port = scroller().getBoundingClientRect();
      const range = scroller().scrollHeight;
      const from = { x: port.left + port.width / 2, y: port.top + port.height / 2 };

      await touchDrag(from, { x: from.x - 120, y: from.y }, { end: "hold" });
      await new Promise(requestAnimationFrame);
      const form = wrapperOf("rsvp");
      try {
        expect(form?.inert).toBe(true);
        expect(barOf(form).getBoundingClientRect().bottom).toBeCloseTo(port.bottom, 0);
        expect(form.getBoundingClientRect().bottom).toBeCloseTo(port.bottom, 0);
        expect(scroller().scrollHeight).toBe(range);
      } finally {
        await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
        await settleSwipe();
      }
      expect(form.hidden).toBe(true);
      expect(form.style.minHeight).toBe("");

      await touchDrag(from, { x: from.x - 250, y: from.y }, { ms: 600 });
      await settleSwipe();
      expect(form.hidden).toBe(false);
      expect(form.style.minHeight).toBe("");
      expect(barOf(form).getBoundingClientRect().bottom).toBeCloseTo(
        scroller().getBoundingClientRect().bottom,
        0,
      );
    });
  }
});

describe("EventSheet — what Chromium makes of a tap on the badge", () => {
  const taps = {
    "sent ahead of the clock": async (at: Point) => {
      lastTouchStamp = Math.max(lastTouchStamp, Date.now() / 1000 + 0.3);
      await tapAt(at);
    },
    "sent on the clock": tapOnTheClock,
  };
  const heardTypes = [
    "touchstart",
    "touchend",
    "touchcancel",
    "pointerdown",
    "pointerup",
    "pointercancel",
    "mousedown",
    "mouseup",
    "contextmenu",
    "click",
    "scroll",
    "resize",
  ];
  async function eventsOf(
    where: "badge" | "body",
    drag: boolean,
    tap: (at: Point) => Promise<void>,
  ) {
    await openOn("details");
    const start = bodyOf("details");
    const held = drag
      ? await holdSettle(() => touchDrag(start, { x: start.x + 120, y: start.y }, { ms: 300 }))
      : undefined;
    const log: string[] = [];
    const t0 = performance.now();
    const on = (e: Event) =>
      log.push(
        `${e.type} at ${Math.round(performance.now() - t0)}ms, stamped ${Math.round(e.timeStamp - t0)}ms, on ${(e.target as Element).tagName ?? "window"}${e.defaultPrevented ? " prevented" : ""}`,
      );
    for (const type of heardTypes) window.addEventListener(type, on, true);
    const ahead = Math.round(lastTouchStamp * 1000 - Date.now());
    const at = where === "badge" ? centre(badge("Give RSVP")) : bodyOf("details");
    const under = document.elementFromPoint(at.x, at.y);
    log.push(
      `at ${Math.round(at.x)},${Math.round(at.y)} in ${innerWidth}x${innerHeight}, over ${under?.tagName} ${under?.className}, top ${JSON.stringify(toTop(at))} in ${top!.innerWidth}x${top!.innerHeight}, scale ${visualViewport?.scale}, touch-action ${under && getComputedStyle(under).touchAction}, points ${navigator.maxTouchPoints}, coarse ${matchMedia("(pointer: coarse)").matches}, ${navigator.userAgent}`,
    );
    try {
      await tap(at);
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } finally {
      for (const type of heardTypes) window.removeEventListener(type, on, true);
    }
    held?.letGo();
    await settleSwipe();
    return { ahead, clicks: log.filter((line) => line.startsWith("click")).length, log };
  }
  for (const where of ["badge", "body"] as const) {
    for (const drag of [true, false]) {
      for (const [name, tap] of Object.entries(taps)) {
        it(`${where}, ${drag ? "after a drag" : "alone"}, ${name}`, async () => {
          const got = await eventsOf(where, drag, tap);
          expect(JSON.stringify(got, null, 1)).toBe("");
        });
      }
    }
  }
  it("the badge, after a drag, as the test sent it at 33577605b", async () => {
    const got = await eventsOf("badge", true, (at) => tapAt(at));
    expect(JSON.stringify(got, null, 1)).toBe("");
  });
});

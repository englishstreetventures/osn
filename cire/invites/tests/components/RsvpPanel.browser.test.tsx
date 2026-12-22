import { cleanup, fireEvent, render, within } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { page, userEvent } from "vitest/browser";

import "../../src/styles/page.css";
import { EventSheet } from "../../src/components/EventSheet";
import type { EventSummary, FamilyMember } from "../../src/components/types";

const event: EventSummary = {
  id: "event-1",
  name: "Mehndi",
  description: "Henna evening",
  startAt: "2026-09-18T16:00:00+10:00",
  endAt: "2026-09-18T22:00:00+10:00",
  timezone: "Australia/Sydney",
  address: "12 Banksia Lane",
  dressCodeDescription: null,
  dressCodePalette: null,
  pinterestUrl: null,
  mapsUrl: null,
  sortOrder: 0,
  imageUrl: null,
};

const members: FamilyMember[] = Array.from({ length: 12 }, (_, i) => ({
  guestId: `guest-${i}`,
  firstName: `Guest${i}`,
  lastName: "Sharma",
  nickname: null,
  eventIds: ["event-1"],
}));

async function open() {
  const view = render(() => (
    <EventSheet
      panel="rsvp"
      siteUrl="https://invite.test/w"
      event={event}
      members={members}
      apiUrl="https://api.test"
      onClose={() => {}}
    />
  ));
  const panel = document.querySelector("dialog") as HTMLElement;
  await new Promise(requestAnimationFrame);
  await Promise.allSettled(panel.getAnimations({ subtree: true }).map((a) => a.finished));
  const scroller = panel.lastElementChild as HTMLElement;
  const bar = view.getByRole("button", { name: "Save" }).parentElement as HTMLElement;
  return { ...view, panel, scroller, bar };
}

describe("RSVP action bar, as laid out", () => {
  afterEach(cleanup);

  it("gives the sheet a scrollport that actually scrolls", async () => {
    const { scroller } = await open();
    expect(scroller.scrollHeight).toBeGreaterThan(scroller.clientHeight);
  });

  it("seats the bar ON the scrollport's bottom edge, not hoisted above it", async () => {
    const { scroller, bar } = await open();
    const gap = scroller.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom;
    expect(Math.abs(gap)).toBeLessThan(1);
  });

  it("keeps the bar in view while the content scrolls under it", async () => {
    const { scroller, bar } = await open();
    const before = bar.getBoundingClientRect().bottom;

    scroller.scrollTop = 0;
    const atTop = bar.getBoundingClientRect().bottom;
    scroller.scrollTop = scroller.scrollHeight;
    const atBottom = bar.getBoundingClientRect().bottom;

    expect(Math.abs(atTop - before)).toBeLessThan(1);
    expect(Math.abs(atBottom - atTop)).toBeLessThan(1);
    const port = scroller.getBoundingClientRect();
    expect(atTop).toBeLessThanOrEqual(port.bottom + 1);
    expect(bar.getBoundingClientRect().top).toBeGreaterThanOrEqual(port.top - 1);
  });

  it("runs the bar full-bleed, edge to edge of the panel", async () => {
    const { panel, bar } = await open();
    const panelRect = panel.getBoundingClientRect();
    const barRect = bar.getBoundingClientRect();
    const contentLeft = panelRect.left + panel.clientLeft;
    expect(Math.abs(barRect.left - contentLeft)).toBeLessThan(1);
    expect(Math.abs(barRect.width - panel.clientWidth)).toBeLessThan(1);
  });

  it("keeps both actions inside the sheet and reachable at a mobile viewport", async () => {
    const { getByRole } = await open();
    for (const name of ["Cancel", "Save"]) {
      const btn = getByRole("button", { name });
      const r = btn.getBoundingClientRect();
      expect(r.width).toBeGreaterThan(0);
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      expect(btn.contains(hit), `${name} is not the topmost element at its own centre`).toBe(true);
    }
  });
});

const DEFAULT_VIEWPORT = [414, 896] as const;

function pair() {
  const fieldset = document.querySelector("dialog fieldset") as HTMLElement;
  const box = within(fieldset);
  return {
    fieldset,
    attending: box.getByRole("button", { name: "Attending" }),
    declined: box.getByRole("button", { name: "Not attending" }),
  };
}

function paint(color: string): string {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 1;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--color-surface");
  ctx.fillRect(0, 0, 1, 1);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3).join(",");
}

function mark(el: HTMLElement) {
  const style = getComputedStyle(el);
  const layers = style.boxShadow === "none" ? [] : style.boxShadow.split(/,(?![^(]*\))/);
  const ring = layers.map((l) => l.trim()).find((l) => !l.startsWith("rgba(0, 0, 0, 0)"));
  const spread = ring?.match(/-?\d+(\.\d+)?px/g)?.at(-1);
  return { edge: paint(style.borderTopColor), ring: spread ? Number.parseFloat(spread) : 0 };
}

describe("the answer pair, as painted", () => {
  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    await page.viewport(...DEFAULT_VIEWPORT);
  });

  it("marks the pressed answer, and only it, whichever is pressed", async () => {
    await open();
    const { attending, declined } = pair();
    await userEvent.unhover(attending);
    const accent = paint(
      getComputedStyle(document.documentElement).getPropertyValue("--ui-accent"),
    );

    fireEvent.click(attending);
    await new Promise(requestAnimationFrame);
    await Promise.all(
      [attending, declined].flatMap((b) => b.getAnimations()).map((a) => a.finished),
    );
    expect(mark(attending)).toEqual({ edge: accent, ring: 2 });
    expect(mark(declined).ring).toBe(0);
    expect(mark(declined).edge).not.toBe(accent);

    fireEvent.click(declined);
    await new Promise(requestAnimationFrame);
    await Promise.all(
      [attending, declined].flatMap((b) => b.getAnimations()).map((a) => a.finished),
    );
    expect(mark(declined)).toEqual({ edge: accent, ring: 2 });
    expect(mark(attending).ring).toBe(0);
    expect(mark(attending).edge).not.toBe(accent);
  });

  it("keeps the chosen answer at full strength while the reply saves", async () => {
    vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
    const { getByRole } = await open();
    const { attending, declined } = pair();
    fireEvent.click(attending);
    fireEvent.click(getByRole("button", { name: "Save" }));
    await new Promise(requestAnimationFrame);
    expect(attending.getAttribute("aria-disabled")).toBe("true");
    expect(getComputedStyle(attending).opacity).toBe("1");
    expect(getComputedStyle(declined).opacity).toBe("1");
  });

  it("stacks the pair inside the fieldset on a 320px phone, labels on one line", async () => {
    await page.viewport(320, 568);
    await open();
    const { fieldset, attending, declined } = pair();
    const inner = fieldset.getBoundingClientRect();
    for (const answer of [attending, declined]) {
      const r = answer.getBoundingClientRect();
      expect(r.left).toBeGreaterThanOrEqual(inner.left);
      expect(r.right).toBeLessThanOrEqual(inner.right);
      expect(r.height).toBeLessThan(50);
      expect(answer.scrollWidth).toBeLessThanOrEqual(answer.clientWidth);
    }
    expect(declined.getBoundingClientRect().top).toBeGreaterThan(
      attending.getBoundingClientRect().bottom - 1,
    );
  });

  it("keeps the pair side by side on a 360px phone, each 44px tall", async () => {
    await page.viewport(360, 740);
    await open();
    const { attending, declined } = pair();
    const a = attending.getBoundingClientRect();
    const d = declined.getBoundingClientRect();
    expect(Math.abs(a.top - d.top)).toBeLessThan(1);
    expect(a.height).toBeGreaterThanOrEqual(44);
    expect(d.height).toBeGreaterThanOrEqual(44);
    expect(declined.scrollWidth).toBeLessThanOrEqual(declined.clientWidth);
  });
});

describe("the sheet's controls, as tall as each other", () => {
  afterEach(async () => {
    cleanup();
    await page.viewport(...DEFAULT_VIEWPORT);
  });

  for (const [name, size] of [
    ["a phone", [390, 844]],
    ["a desk", [1280, 900]],
  ] as const) {
    it(`sets Cancel and Save at the answer pair's height, on ${name}`, async () => {
      await page.viewport(size[0], size[1]);
      const { getByRole } = await open();
      const { attending } = pair();
      const answer = attending.getBoundingClientRect().height;
      const root = Number.parseFloat(getComputedStyle(document.documentElement).fontSize);
      expect(answer).toBeCloseTo(2.75 * root, 1);
      const save = getByRole("button", { name: "Save" });
      expect(save.getBoundingClientRect().height).toBeCloseTo(answer, 1);
      expect(Number.parseFloat(getComputedStyle(save).borderTopLeftRadius)).toBeGreaterThanOrEqual(
        answer / 2,
      );
      expect(getComputedStyle(save).borderTopWidth).toBe("1px");
      expect(getByRole("button", { name: "Cancel" }).getBoundingClientRect().height).toBeCloseTo(
        answer,
        1,
      );
    });
  }
});

describe("Save, as painted", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it("dims while the reply saves, then says Saved at full strength", async () => {
    let answer: (response: Response) => void = () => {};
    vi.stubGlobal(
      "fetch",
      () =>
        new Promise<Response>((resolve) => {
          answer = resolve;
        }),
    );
    const { getByRole, findByRole } = await open();
    fireEvent.click(pair().attending);
    fireEvent.click(getByRole("button", { name: "Save" }));
    expect(getComputedStyle(await findByRole("button", { name: "Saving…" })).opacity).toBe("0.4");

    answer(Response.json({ rsvps: [] }));
    const saved = getComputedStyle(await findByRole("button", { name: "Saved" }));
    expect(saved.opacity).toBe("1");
    expect(saved.cursor).toBe("default");
  });
});

import { Temporal } from "@shared/temporal";
import type { JSX } from "@solidjs/web";
import { cleanup, render, screen } from "@tools/solid-testing";
import { createSignal, flush, For } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { cdp, page, userEvent } from "vitest/browser";

import { settleCurve } from "../src/lib/spring";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../src/ui/dialog";
import { emulateMedia, frames, wait } from "./test-support/motion";

import "./test-support/tailwind.css";

const shot = (name: string) => `__screenshots__/dialog-drag.browser.test.tsx/${name}.png`;

afterEach(async () => {
  await cdp()
    .send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] })
    .catch(() => {});
});

async function atSize(width: number, height = 844) {
  await page.viewport(width, height);
  await vi.waitFor(() => {
    if (innerWidth !== width) throw new Error("viewport not resized yet");
  });
}

interface Point {
  x: number;
  y: number;
}

function toTop(p: Point): Point {
  const frame = window.frameElement?.getBoundingClientRect();
  if (!frame) return p;
  const scale = frame.width / innerWidth;
  return { x: frame.left + p.x * scale, y: frame.top + p.y * scale };
}

let clock = 0;

function finger() {
  let t = Math.max(Temporal.Now.instant().epochMilliseconds / 1000, clock + 0.05);
  let at: Point = { x: 0, y: 0 };
  const send = async (type: "touchStart" | "touchMove" | "touchEnd", point?: Point) => {
    clock = t;
    const ahead = t * 1000 - Temporal.Now.instant().epochMilliseconds;
    if (ahead > 0) await wait(ahead);
    return cdp().send("Input.dispatchTouchEvent", {
      type,
      timestamp: t,
      touchPoints: point ? [{ ...toTop(point), id: 1, radiusX: 1, radiusY: 1, force: 1 }] : [],
    });
  };
  return {
    async down(p: Point) {
      at = p;
      await send("touchStart", p);
    },
    async to(p: Point, ms = 16) {
      t += ms / 1000;
      at = p;
      await send("touchMove", p);
    },
    async by(dy: number, steps: number, ms = 16, each?: (moved: number) => void) {
      const from = at;
      for (let i = 1; i <= steps; i++) {
        await this.to({ x: from.x, y: from.y + (dy * i) / steps }, ms);
        each?.((dy * i) / steps);
      }
    },
    async up(ms = 16) {
      t += ms / 1000;
      await send("touchEnd");
    },
    get at() {
      return at;
    },
  };
}

async function mouseDrag(from: Point, to: Point, steps: number, each?: () => void) {
  const a = toTop(from);
  const b = toTop(to);
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mousePressed",
    ...a,
    button: "left",
    buttons: 1,
    clickCount: 1,
  });
  for (let i = 1; i <= steps; i++) {
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: a.x + ((b.x - a.x) * i) / steps,
      y: a.y + ((b.y - a.y) * i) / steps,
      button: "left",
      buttons: 1,
    });
    each?.();
  }
  await wait(150);
  await cdp().send("Input.dispatchMouseEvent", {
    type: "mouseReleased",
    ...b,
    button: "left",
    buttons: 0,
    clickCount: 1,
  });
}

const panel = () => document.querySelector<HTMLElement>('[role="dialog"]');
const sheet = () => {
  const found = panel();
  if (!found) throw new Error("no sheet");
  return found;
};

function scrimOf(el: HTMLElement): HTMLElement {
  const scrim = el.previousElementSibling;
  if (!(scrim instanceof HTMLElement) || getComputedStyle(scrim).position !== "fixed") {
    throw new Error("no scrim before the sheet");
  }
  return scrim;
}

function offset(el = sheet()): number {
  const t = getComputedStyle(el).transform;
  return t && t !== "none" ? new DOMMatrixReadOnly(t).m42 : 0;
}

const opacity = (el: HTMLElement) => Number(getComputedStyle(el).opacity);

function handle(el = sheet()): Point {
  const r = el.querySelector("[data-dialog-header]")!.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function centre(el: Element): Point {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

function owned(el = sheet()) {
  const s = el.style;
  const veil = scrimOf(el).style;
  const timing = (t: CSSStyleDeclaration) => [
    t.transitionProperty,
    t.transitionDuration,
    t.transitionTimingFunction,
  ];
  return {
    panel: [s.transform, ...timing(s), s.opacity, s.boxShadow],
    scrim: [veil.opacity, ...timing(veil)],
  };
}
const NOTHING_OWNED = { panel: ["", "", "", "", "", ""], scrim: ["", "", "", ""] };

async function settled(el = sheet()) {
  await frames();
  await vi.waitFor(
    async () => {
      const runs = [...el.getAnimations(), ...scrimOf(el).getAnimations()].filter(
        (a) => a.playState !== "finished",
      );
      if (runs.length > 0) {
        await Promise.all(runs.map((a) => a.finished.catch(() => undefined)));
        throw new Error("still moving");
      }
    },
    { timeout: 3000 },
  );
  await frames();
}

async function atRest(el = sheet()) {
  await vi.waitFor(
    () => {
      expect(owned(el)).toEqual(NOTHING_OWNED);
      expect(offset(el)).toBe(0);
    },
    { timeout: 3000 },
  );
}

async function gone() {
  await vi.waitFor(() => expect(panel()).toBeNull(), { timeout: 3000 });
}

function Body(props: { tall?: boolean; field?: boolean }) {
  return (
    <>
      {props.field ? (
        <div class="flex flex-col gap-1 p-4">
          <label for="name">Name</label>
          <input id="name" class="h-10 border" />
        </div>
      ) : null}
      {props.tall ? (
        <div class="flex flex-col py-2">
          <For each={Array.from({ length: 30 }, (_, i) => i + 1)}>
            {(n) => (
              <button type="button" class="h-14 w-full text-left">
                Profile {n}
              </button>
            )}
          </For>
        </div>
      ) : (
        <p class="p-4">Your RSVP is removed and the host is told.</p>
      )}
    </>
  );
}

let leaves = 0;

function UncontrolledSheet(props: {
  tall?: boolean;
  field?: boolean;
  dismissible?: boolean;
  onDismissAttempt?: (details: { reason: string }) => void;
  presentation?: "sheet" | "centred" | "bottom";
}) {
  return (
    <Dialog dismissible={props.dismissible} onDismissAttempt={props.onDismissAttempt}>
      <DialogTrigger>Open</DialogTrigger>
      <DialogContent presentation={props.presentation ?? "sheet"}>
        <SheetParts {...props} />
      </DialogContent>
    </Dialog>
  );
}

function SheetParts(props: { tall?: boolean; field?: boolean }): JSX.Element {
  return (
    <>
      <DialogHeader>
        <DialogTitle>Leave this event?</DialogTitle>
        <DialogClose aria-label="Close" treatment="glyph">
          ×
        </DialogClose>
      </DialogHeader>
      <Body tall={props.tall} field={props.field} />
      <DialogFooter>
        <DialogClose>Stay</DialogClose>
        <button type="button" class="h-10 px-4" onClick={() => leaves++}>
          Leave
        </button>
      </DialogFooter>
    </>
  );
}

async function openSheet(props: Parameters<typeof UncontrolledSheet>[0] = {}) {
  leaves = 0;
  render(() => <UncontrolledSheet {...props} />);
  const trigger = screen.getByRole("button", { name: "Open" });
  await userEvent.click(trigger);
  const el = await vi.waitFor(sheet, { timeout: 3000 });
  await settled(el);
  return { el, trigger, height: el.offsetHeight };
}

describe("a sheet dragged by its title row", () => {
  it("follows the finger to the pixel, and its scrim fades with it", async () => {
    await atSize(390);
    const { el, height } = await openSheet();
    const top0 = el.getBoundingClientRect().top;
    const f = finger();
    await f.down(handle(el));
    let worst = 0;
    let scrimAtHalf = 1;
    await f.by(height * 0.5, 25, 16, (moved) => {
      worst = Math.max(worst, Math.abs(el.getBoundingClientRect().top - top0 - moved));
      scrimAtHalf = opacity(scrimOf(el));
    });
    expect(worst, "the panel strayed from the finger").toBeLessThanOrEqual(1);
    expect(scrimAtHalf).toBeGreaterThan(0.4);
    expect(scrimAtHalf).toBeLessThan(0.6);
    await page.screenshot({ path: shot("mid-drag-390-light") });
    await f.up(150);
  });

  it("let go slowly past a quarter of its height, carries on down on the spring and gives focus back", async () => {
    await atSize(390);
    const { el, trigger, height } = await openSheet({ tall: true });
    const f = finger();
    await f.down(handle(el));
    await f.by(height * 0.5, 25);
    await wait(150);
    const released = offset(el);
    await f.up(150);
    const time = el.style.transitionDuration;
    expect(time).toMatch(/ms$/);
    expect(scrimOf(el).style.transitionDuration).toBe(time);
    const spring = settleCurve(released, height, 0, { endWithinPx: 3 })!.duration;
    expect(Number.parseFloat(time)).toBeCloseTo(spring, 0);
    expect(Number.parseFloat(time), "it ran on to rest").toBeLessThan(
      settleCurve(released, height, 0)!.duration,
    );
    expect(Number.parseFloat(time)).toBeLessThan(360);
    expect(el.style.transitionTimingFunction).toMatch(/^linear\(/);
    await vi.waitFor(
      () =>
        expect(offset(el), "it did not carry on down from where it was let go").toBeGreaterThan(
          released,
        ),
      { timeout: 300, interval: 5 },
    );
    await wait(240);
    expect(panel(), "it was unmounted before the spring ended").not.toBeNull();
    await gone();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });

  it("let go short, goes back to rest and leaves nothing of the drag on it", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const pointer = el.style.pointerEvents;
    const header = el.style.getPropertyValue("--ui-dialog-header-height");
    const f = finger();
    await f.down(handle(el));
    await f.by(30, 6);
    await f.up(150);
    await atRest(el);
    expect(el.style.pointerEvents).toBe(pointer);
    expect(el.style.getPropertyValue("--ui-dialog-header-height")).toBe(header);
    await userEvent.click(screen.getByText("Stay"));
    const exit = getComputedStyle(el);
    expect(exit.transitionDuration.split(",")[0]).toBe("0.2s");
    expect(exit.transitionTimingFunction.split(", cubic")[0]).toBe(
      "cubic-bezier(0.32, 0.72, 0, 1)",
    );
    await gone();
  });

  it("flicked down a short way, closes", async () => {
    await atSize(390);
    const { el, height } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(36, 3, 8);
    expect(offset(el)).toBeLessThan(height * 0.25);
    await f.up(8);
    await gone();
  });

  it("twitched down fast but under 24px, stays open", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(10, 1, 8);
    await f.up(8);
    await atRest(el);
    expect(panel()).toBe(el);
  });

  it("pulled past a quarter and flicked back up at the end, stays open", async () => {
    await atSize(390);
    const { el, height } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(height * 0.6, 20);
    await f.by(-30, 3, 8);
    expect(offset(el)).toBeGreaterThan(height * 0.25);
    await f.up(8);
    await atRest(el);
    expect(panel()).not.toBeNull();
  });

  it("taps the close glyph in the title row, a few pixels of jitter and all", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const glyph = screen.getByRole("button", { name: "Close" });
    const f = finger();
    await f.down(centre(glyph));
    await f.by(3, 1);
    await f.up(40);
    await gone();
    expect(el.isConnected).toBe(false);
  });

  it("follows a mouse too, and closes on it", async () => {
    await atSize(390);
    const { el, trigger, height } = await openSheet();
    const from = handle(el);
    const top0 = el.getBoundingClientRect().top;
    let worst = 0;
    let step = 0;
    await mouseDrag(from, { x: from.x, y: from.y + height * 0.45 }, 20, () => {
      step++;
      worst = Math.max(
        worst,
        Math.abs(el.getBoundingClientRect().top - top0 - (height * 0.45 * step) / 20),
      );
    });
    expect(worst).toBeLessThanOrEqual(1);
    await gone();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("the title row as the handle", () => {
  it("takes no touch scroll or selection and shows the grab cursor below md, and none of it from md", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const header = el.querySelector<HTMLElement>("[data-dialog-header]")!;
    const glyph = screen.getByRole("button", { name: "Close" });
    const below = getComputedStyle(header);
    expect([below.touchAction, below.userSelect, below.cursor]).toEqual(["none", "none", "grab"]);
    expect(getComputedStyle(glyph).cursor, "the close glyph lost its pointer").toBe("pointer");
    const from = handle(el);
    const a = toTop(from);
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...a,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: a.x,
      y: a.y + 20,
      button: "left",
      buttons: 1,
    });
    expect(getComputedStyle(el).cursor).toBe("grabbing");
    expect(getComputedStyle(header).cursor).toBe("grabbing");
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: a.x,
      y: a.y + 20,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await atRest(el);
    cleanup();
    await atSize(1024, 800);
    const card = (await openSheet()).el;
    const above = getComputedStyle(card.querySelector<HTMLElement>("[data-dialog-header]")!);
    expect([above.touchAction, above.userSelect, above.cursor]).toEqual(["auto", "auto", "auto"]);
  });

  it("pulled up past rest, gives on the band and fills the gap under it with its own surface", async () => {
    await atSize(390);
    const { el, height } = await openSheet();
    const surface = getComputedStyle(el).backgroundColor;
    const corner = Number.parseFloat(getComputedStyle(el).borderTopLeftRadius);
    const f = finger();
    await f.down(handle(el));
    await f.by(-150, 10);
    const up = offset(el);
    expect(up).toBeLessThan(-10);
    expect(up, "it followed the finger past rest").toBeGreaterThan(-150);
    expect(el.style.boxShadow).toContain(`${height - corner}px`);
    expect(el.style.boxShadow).toContain(surface);
    await page.screenshot({ path: shot("pulled-up-390-light") });
    await f.up(150);
    await atRest(el);
  });
});

describe("a moving sheet", () => {
  it("is caught by a finger that moves, and follows it from where it was", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(40, 5);
    await f.up(150);
    await wait(45);
    const g = finger();
    await g.down(handle(el));
    await g.by(2, 1);
    const caught = offset(el);
    expect(caught, "it had already landed").toBeGreaterThan(1);
    await wait(150);
    expect(Math.abs(offset(el) - caught), "it went on settling under the finger").toBeLessThan(0.5);
    await g.by(30, 3);
    expect(Math.abs(offset(el) - (caught + 30))).toBeLessThanOrEqual(1);
    await g.up(150);
    await atRest(el);
  });

  it("is caught as it rises, and follows the finger from where it was", async () => {
    await atSize(390);
    document.documentElement.style.setProperty("--ui-dur-slow", "3000ms");
    onTestFinished(() => {
      document.documentElement.style.removeProperty("--ui-dur-slow");
    });
    leaves = 0;
    render(() => <UncontrolledSheet />);
    await userEvent.click(screen.getByRole("button", { name: "Open" }));
    const el = await vi.waitFor(sheet, { timeout: 3000 });
    await vi.waitFor(
      () => {
        const y = offset(el);
        expect(y).toBeLessThan(100);
        expect(y).toBeGreaterThan(40);
      },
      { timeout: 3000, interval: 1 },
    );
    clock = 0;
    const f = finger();
    await f.down(handle(el));
    await f.by(2, 1);
    const caught = offset(el);
    expect(caught, "it jumped to rest under the finger").toBeGreaterThan(10);
    await wait(150);
    expect(Math.abs(offset(el) - caught), "it went on rising under the finger").toBeLessThan(0.5);
    await f.by(30, 3);
    expect(Math.abs(offset(el) - (caught + 30))).toBeLessThanOrEqual(1);
    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await atRest(el);
  });

  it("closed by Cancel as it springs back, leaves on the class's exit with nothing of the drag's left", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(30, 6);
    await f.up(150);
    await wait(45);
    expect(offset(el), "it had already landed").toBeGreaterThan(1);
    const stay = toTop(centre(screen.getByText("Stay")));
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...stay,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      ...stay,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    expect(el.hasAttribute("data-closed"), "Cancel did not close it").toBe(true);
    expect(owned(el)).toEqual(NOTHING_OWNED);
    expect(getComputedStyle(el).transitionDuration.split(",")[0]).toBe("0.2s");
    await frames(1);
    const slide = el
      .getAnimations()
      .find((a) => a instanceof CSSTransition && a.transitionProperty === "transform");
    expect(slide?.effect?.getTiming().duration, "the exit runs on the return's spring").toBe(200);
    await gone();
  });

  it("dragged from the close glyph past the slop and let go short, stays open", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const glyph = screen.getByRole("button", { name: "Close" });
    const f = finger();
    await f.down(centre(glyph));
    await f.by(12, 2);
    await f.up(150);
    await atRest(el);
    await wait(400);
    expect(panel(), "the glyph's click closed it").toBe(el);
  });

  it("lets a tap during its return land, and the tap's click through", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(20, 4);
    await f.up(150);
    await wait(45);
    const leave = screen.getByRole("button", { name: "Leave" });
    expect(offset(el), "it had already landed").toBeGreaterThan(1);
    const g = finger();
    await g.down(centre(leave));
    await g.up(40);
    await atRest(el);
    await vi.waitFor(() => expect(leaves, "the tap's click was swallowed").toBe(1), {
      timeout: 1000,
    });
  });
});

describe("a sheet whose body scrolls", () => {
  it("scrolls its list by touch, and drags only from its title row while scrolled", async () => {
    await atSize(390);
    const { el } = await openSheet({ tall: true });
    expect(el.scrollHeight).toBeGreaterThan(el.clientHeight);
    const box = el.getBoundingClientRect();
    const x = box.left + box.width / 2;

    const f = finger();
    await f.down({ x, y: box.bottom - 160 });
    let moved = 0;
    await f.by(-260, 20, 16, () => (moved = Math.max(moved, Math.abs(offset(el)))));
    await f.up(150);
    await vi.waitFor(() => expect(el.scrollTop).toBeGreaterThan(50), { timeout: 3000 });
    expect(moved).toBeLessThan(0.5);
    await wait(600);
    const scrolled = el.scrollTop;
    await page.screenshot({ path: shot("tall-scrolled-390-light") });

    const g = finger();
    await g.down({ x, y: box.top + 300 });
    await g.by(96, 12, 16, () => (moved = Math.max(moved, Math.abs(offset(el)))));
    await g.up(150);
    await wait(600);
    expect(el.scrollTop).toBeLessThan(scrolled);
    expect(moved, "a drag in a scrolled list moved the sheet").toBeLessThan(0.5);

    const before = el.scrollTop;
    const h = finger();
    await h.down(handle(el));
    await h.by(60, 6);
    expect(Math.abs(offset(el) - 60)).toBeLessThanOrEqual(1);
    expect(el.scrollTop).toBe(before);
    await h.up(150);
    await atRest(el);
  });

  it("at the top of its list, moves with a pull down the list, from where the slop let it go", async () => {
    await atSize(390);
    const { el } = await openSheet({ tall: true });
    const box = el.getBoundingClientRect();
    const k = finger();
    await k.down({ x: box.left + box.width / 2, y: box.top + 300 });
    await k.by(8, 1);
    expect(offset(el), "it moved inside the slop").toBe(0);
    await k.by(8, 1);
    const start = offset(el);
    expect(start, "it jumped as the drag began").toBeLessThanOrEqual(1);
    let scrolledBy = 0;
    await k.by(64, 8, 16, () => (scrolledBy = Math.max(scrolledBy, el.scrollTop)));
    expect(Math.abs(offset(el) - start - 64)).toBeLessThanOrEqual(1);
    expect(scrolledBy, "the list scrolled under the drag").toBe(0);
    await k.up(150);
    await atRest(el);
  });

  it("at its top, a press that goes down then turns up still drags it, up on the band", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const body = el.querySelector("p")!;
    const f = finger();
    await f.down(centre(body));
    await f.by(4, 1);
    await f.by(-40, 5);
    expect(offset(el), "the press went dead").toBeLessThan(-1);
    expect(offset(el), "it followed the finger past rest").toBeGreaterThan(-40);
    await f.up(150);
    await atRest(el);
  });

  it("leaves a drag that starts in a text field to the field", async () => {
    await atSize(390);
    const { el } = await openSheet({ field: true });
    const field = screen.getByLabelText("Name");
    field.focus();
    const f = finger();
    await f.down(centre(field));
    let moved = 0;
    await f.by(120, 10, 16, () => (moved = Math.max(moved, Math.abs(offset(el)))));
    await f.up(150);
    expect(moved).toBeLessThan(0.5);
    expect(document.activeElement).toBe(field);
  });
});

describe("a bottom sheet, at a desk's width", () => {
  it("sits flush at the foot, full width, takes the handle's cursor, and a drag closes it", async () => {
    await atSize(1280, 800);
    const { el, trigger, height } = await openSheet({ presentation: "bottom" });
    const box = el.getBoundingClientRect();
    expect(Math.round(box.bottom), "not at the foot").toBe(innerHeight);
    expect(Math.round(box.left)).toBe(0);
    expect(Math.round(box.width), "not full width").toBe(innerWidth);
    const header = getComputedStyle(el.querySelector<HTMLElement>("[data-dialog-header]")!);
    expect([header.touchAction, header.userSelect, header.cursor]).toEqual([
      "none",
      "none",
      "grab",
    ]);
    await page.screenshot({ path: shot("bottom-1280-light") });
    const from = handle(el);
    await mouseDrag(from, { x: from.x, y: from.y + height * 0.45 }, 20);
    await gone();
    await vi.waitFor(() => expect(document.activeElement).toBe(trigger));
  });
});

describe("a sheet that cannot close", () => {
  it("gives with resistance and goes back; Escape and the scrim do nothing", async () => {
    await atSize(390);
    const attempts: string[] = [];
    const { el } = await openSheet({
      dismissible: false,
      onDismissAttempt: (details) => attempts.push(details.reason),
    });
    const f = finger();
    await f.down(handle(el));
    await f.by(150, 10);
    const pulled = offset(el);
    expect(pulled).toBeGreaterThan(10);
    expect(pulled).toBeLessThan(90);
    await wait(100);
    await f.up(16);
    await atRest(el);
    expect(attempts, "the drag asked to close").toEqual([]);
    await userEvent.keyboard("{Escape}");
    await userEvent.click(scrimOf(el), { position: { x: 20, y: 20 } });
    await wait(300);
    expect(panel()).toBe(el);
    expect(attempts).toEqual(["escape-key", "outside-press"]);
  });

  it("that turns unable to close in the middle of a drag, goes back however far it was pulled", async () => {
    await atSize(390);
    const [dismissible, setDismissible] = createSignal(true);
    render(() => (
      <Dialog defaultOpen dismissible={dismissible()}>
        <DialogContent presentation="sheet">
          <SheetParts />
        </DialogContent>
      </Dialog>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const f = finger();
    await f.down(handle(el));
    await f.by(el.offsetHeight * 0.5, 20);
    setDismissible(false);
    await f.up(150);
    await atRest(el);
    expect(panel()).toBe(el);
  });

  it("when its host refuses in onOpenChange, goes back and drags again", async () => {
    await atSize(390);
    const asked: boolean[] = [];
    render(() => (
      <Dialog open onOpenChange={(next) => asked.push(next)}>
        <DialogContent presentation="sheet">
          <SheetParts />
        </DialogContent>
      </Dialog>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const height = el.offsetHeight;
    const f = finger();
    await f.down(handle(el));
    await f.by(height * 0.5, 20);
    await f.up(150);
    expect(asked).toEqual([false]);
    await atRest(el);
    const g = finger();
    await g.down(handle(el));
    await g.by(30, 3);
    expect(Math.abs(offset(el) - 30)).toBeLessThanOrEqual(1);
    await g.up(150);
    await atRest(el);
  });
});

describe("a sheet that changes its mind", () => {
  it("closed by Escape in the middle of a drag, leaves on the class's exit from where it is", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(60, 6);
    await userEvent.keyboard("{Escape}");
    expect(owned(el)).toEqual(NOTHING_OWNED);
    expect(getComputedStyle(el).transitionDuration.split(",")[0]).toBe("0.2s");
    const at = offset(el);
    expect(at, "it jumped back to rest first").toBeGreaterThan(50);
    await frames(2);
    expect(panel(), "it left the page as Escape closed it").toBe(el);
    expect(offset(el), "it did not slide on down from where it was").toBeGreaterThan(at);
    await f.up(16);
    await gone();
  });

  it("reopened as it leaves after a drag, turns round and drags again", async () => {
    await atSize(390);
    const [open, setOpen] = createSignal(true);
    render(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent presentation="sheet">
          <SheetParts />
        </DialogContent>
      </Dialog>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const f = finger();
    await f.down(handle(el));
    await f.by(el.offsetHeight * 0.5, 20);
    await f.up(150);
    await wait(80);
    expect(open()).toBe(false);
    setOpen(true);
    await settled(el);
    await atRest(el);
    expect(panel()).toBe(el);
    const g = finger();
    await g.down(handle(el));
    await g.by(30, 3);
    expect(Math.abs(offset(el) - 30)).toBeLessThanOrEqual(1);
    await g.up(150);
    await atRest(el);
  });
});

describe("a sheet its host closes", () => {
  it("in the middle of a drag, leaves from where it is", async () => {
    await atSize(390);
    const [open, setOpen] = createSignal(true);
    render(() => (
      <Dialog open={open()} onOpenChange={setOpen}>
        <DialogContent presentation="sheet">
          <SheetParts />
        </DialogContent>
      </Dialog>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const f = finger();
    await f.down(handle(el));
    await f.by(60, 6);
    expect(() => {
      setOpen(false);
      flush();
    }).not.toThrow();
    expect(owned(el)).toEqual(NOTHING_OWNED);
    expect(el.hasAttribute("data-dragging")).toBe(false);
    expect(getComputedStyle(el.querySelector("[data-dialog-header]")!).cursor).toBe("grab");
    const at = offset(el);
    expect(at, "it jumped back to rest first").toBeGreaterThan(50);
    await frames(2);
    expect(panel(), "it left the page as its host closed it").toBe(el);
    expect(offset(el), "it did not slide on down from where it was").toBeGreaterThan(at);
    await f.up(16);
    await gone();
  });

  it("after refusing a slow release, leaves from where the spring back has it", async () => {
    await atSize(390);
    const [open, setOpen] = createSignal(true);
    let asked = 0;
    render(() => (
      <Dialog
        open={open()}
        onOpenChange={(next) => {
          if (next) return;
          asked++;
          setTimeout(() => setOpen(false), 40);
        }}
      >
        <DialogContent presentation="sheet">
          <SheetParts />
        </DialogContent>
      </Dialog>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const f = finger();
    await f.down(handle(el));
    await f.by(el.offsetHeight * 0.5, 20);
    await wait(150);
    await f.up(150);
    expect(asked).toBe(1);
    expect(open(), "the host had not refused").toBe(true);
    await vi.waitFor(() => expect(open()).toBe(false), { timeout: 500, interval: 1 });
    flush();
    expect(owned(el)).toEqual(NOTHING_OWNED);
    const at = offset(el);
    expect(at, "it had already landed").toBeGreaterThan(1);
    await frames(2);
    expect(offset(el), "it did not leave from where it was").toBeGreaterThan(at);
    await gone();
  });
});

describe("a sheet that leaves", () => {
  it("lets no press through to the page while it slides out after a drag", async () => {
    await atSize(390);
    const behind = vi.fn();
    render(() => (
      <>
        <button
          type="button"
          style={{ position: "fixed", inset: "0", width: "100%", height: "100%" }}
          onClick={behind}
        >
          Behind
        </button>
        <Dialog defaultOpen>
          <DialogContent presentation="sheet">
            <SheetParts />
          </DialogContent>
        </Dialog>
      </>
    ));
    const el = await vi.waitFor(sheet);
    await settled(el);
    const f = finger();
    await f.down(handle(el));
    await f.by(el.offsetHeight * 0.5, 20);
    await f.up(150);
    expect(panel(), "it left the page at once").toBe(el);
    const spot = toTop({ x: 20, y: 20 });
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await cdp().send("Input.dispatchMouseEvent", {
        type,
        ...spot,
        button: "left",
        buttons: type === "mousePressed" ? 1 : 0,
        clickCount: 1,
      });
    }
    await gone();
    expect(behind).not.toHaveBeenCalled();
    await frames();
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await cdp().send("Input.dispatchMouseEvent", {
        type,
        ...spot,
        button: "left",
        buttons: type === "mousePressed" ? 1 : 0,
        clickCount: 1,
      });
    }
    expect(behind, "a press once it had gone did not reach the page").toHaveBeenCalledTimes(1);
  });
});

describe("a drag the browser takes back", () => {
  it("never closes the sheet, however far it was pulled", async () => {
    await atSize(390);
    const { el, height } = await openSheet();
    const f = finger();
    await f.down(handle(el));
    await f.by(height * 0.5, 20);
    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await atRest(el);
    expect(panel()).toBe(el);
  });

  it("follows the first finger only, whatever a second finger or a mouse does", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const one = handle(el);
    const two = { x: one.x + 60, y: one.y };
    const point = (p: Point, id: number) => ({ ...toTop(p), id, radiusX: 1, radiusY: 1, force: 1 });
    const t0 = Math.max(Temporal.Now.instant().epochMilliseconds / 1000, clock + 0.05) - 1;
    const touch = (type: "touchStart" | "touchMove", points: [Point, number][], dt: number) =>
      cdp().send("Input.dispatchTouchEvent", {
        type,
        timestamp: t0 + dt,
        touchPoints: points.map(([p, id]) => point(p, id)),
      });
    await touch("touchStart", [[one, 1]], 0);
    await touch("touchMove", [[{ x: one.x, y: one.y + 20 }, 1]], 0.016);
    const first = offset(el);
    expect(Math.abs(first - 20)).toBeLessThanOrEqual(1);
    await touch(
      "touchStart",
      [
        [{ x: one.x, y: one.y + 20 }, 1],
        [two, 2],
      ],
      0.032,
    );
    await touch(
      "touchMove",
      [
        [{ x: one.x, y: one.y + 20 }, 1],
        [{ x: two.x, y: two.y + 80 }, 2],
      ],
      0.048,
    );
    expect(Math.abs(offset(el) - first), "the second finger moved the sheet").toBeLessThanOrEqual(
      1,
    );
    const m = toTop({ x: one.x - 60, y: one.y + 20 });
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mousePressed",
      ...m,
      button: "left",
      buttons: 1,
      clickCount: 1,
    });
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: m.x,
      y: m.y + 80,
      button: "left",
      buttons: 1,
    });
    expect(Math.abs(offset(el) - first), "the mouse moved the sheet").toBeLessThanOrEqual(1);
    await cdp().send("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: m.x,
      y: m.y + 80,
      button: "left",
      buttons: 0,
      clickCount: 1,
    });
    await cdp().send("Input.dispatchTouchEvent", { type: "touchCancel", touchPoints: [] });
    await atRest(el);
  });
});

describe("what never drags", () => {
  it("a centred dialog at a phone's width, whose title row stays an ordinary one", async () => {
    await atSize(390);
    const { el } = await openSheet({ presentation: "centred" });
    const header = el.querySelector<HTMLElement>("[data-dialog-header]")!;
    expect(getComputedStyle(header).touchAction).toBe("auto");
    const top0 = el.getBoundingClientRect().top;
    const f = finger();
    await f.down(handle(el));
    let moved = 0;
    await f.by(
      150,
      10,
      16,
      () => (moved = Math.max(moved, Math.abs(el.getBoundingClientRect().top - top0))),
    );
    await f.up(150);
    expect(moved).toBeLessThan(0.5);
  });

  it("a drag with the mouse's other buttons", async () => {
    await atSize(390);
    const { el } = await openSheet();
    const a = toTop(handle(el));
    for (const button of ["right", "middle"] as const) {
      const held = button === "right" ? 2 : 4;
      await cdp().send("Input.dispatchMouseEvent", {
        type: "mousePressed",
        ...a,
        button,
        buttons: held,
        clickCount: 1,
      });
      await cdp().send("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: a.x,
        y: a.y + 60,
        button,
        buttons: held,
      });
      expect(offset(el), `a ${button}-button drag moved it`).toBe(0);
      await cdp().send("Input.dispatchMouseEvent", {
        type: "mouseReleased",
        x: a.x,
        y: a.y + 60,
        button,
        buttons: 0,
        clickCount: 1,
      });
    }
    await userEvent.keyboard("{Escape}");
    await gone();
  });

  it("the centred card at md and up", async () => {
    await atSize(1024, 800);
    const { el } = await openSheet();
    const top0 = el.getBoundingClientRect().top;
    const f = finger();
    await f.down(handle(el));
    let moved = 0;
    await f.by(
      150,
      10,
      16,
      () => (moved = Math.max(moved, Math.abs(el.getBoundingClientRect().top - top0))),
    );
    await f.up(150);
    expect(moved).toBeLessThan(0.5);
    await userEvent.keyboard("{Escape}");
    await gone();
  });
});

describe("under reduced motion", () => {
  it("follows the finger, fades where it was let go, and dips back from a short drag", async () => {
    await atSize(390);
    await emulateMedia({ reducedMotion: "reduce" });
    const { el, height } = await openSheet();
    const top0 = el.getBoundingClientRect().top;
    const f = finger();
    await f.down(handle(el));
    let worst = 0;
    await f.by(40, 5, 16, (moved) => {
      worst = Math.max(worst, Math.abs(el.getBoundingClientRect().top - top0 - moved));
    });
    expect(worst).toBeLessThanOrEqual(1);
    await f.up(150);
    const seen: { y: number; o: number }[] = [];
    const deadline = performance.now() + 600;
    while (performance.now() < deadline) {
      seen.push({ y: offset(el), o: opacity(el) });
      await frames(1);
    }
    expect(
      seen.some((s) => s.o < 1 && Math.abs(s.y - 40) < 0.5),
      "it never faded where it was",
    ).toBe(true);
    expect(
      seen.every((s) => Math.abs(s.y - 40) < 0.5 || Math.abs(s.y) < 0.5),
      "it slid",
    ).toBe(true);
    await atRest(el);
    expect(opacity(el)).toBe(1);

    const g = finger();
    await g.down(handle(el));
    await g.by(height * 0.5, 20);
    await wait(150);
    const released = offset(el);
    await g.up(150);
    const a = await vi.waitFor(
      () => {
        const read = { y: offset(el), o: opacity(el) };
        expect(read.o, "it never began to fade").toBeLessThan(1);
        return read;
      },
      { timeout: 300, interval: 5 },
    );
    const b = await vi.waitFor(
      () => {
        const read = { y: offset(el), o: opacity(el) };
        expect(read.o, "it stopped fading").toBeLessThan(a.o);
        return read;
      },
      { timeout: 300, interval: 5 },
    );
    expect(Math.abs(a.y - released), "it moved as it faded").toBeLessThan(0.5);
    expect(Math.abs(b.y - released), "it moved as it faded").toBeLessThan(0.5);
    await gone();
  });
});

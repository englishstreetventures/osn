/// <reference types="@testing-library/jest-dom/vitest" />
import { Popover, PopoverContent, PopoverTrigger } from "@shared/ui/ui/popover";
import { cleanup, render, screen, within } from "@tools/solid-testing";
import { createSignal, flush, Show } from "solid-js";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";

import "../../src/styles/global.css";

import { cdp, commands, page, userEvent } from "vitest/browser";

import { IconButton, TipLayer, TipNote } from "../../src/components/ActionTip";
import DatePicker from "../../src/components/DatePicker";

const NOTE = "A guest opened this invite";

afterEach(async () => {
  cleanup();
  await commands.emulateMedia({ reducedMotion: "no-preference" });
});

const panel = () => document.querySelector<HTMLElement>("[data-tip-panel]");

const frames = (n = 2) =>
  new Promise<void>((resolve) => {
    const step = (left: number) =>
      requestAnimationFrame(() => (left <= 1 ? resolve() : step(left - 1)));
    step(n);
  });
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function opened(): Promise<HTMLElement> {
  return vi.waitFor(
    () => {
      const shown = panel();
      expect(shown).not.toBeNull();
      return shown!;
    },
    { timeout: 2_000 },
  );
}

async function closed() {
  await vi.waitFor(() => expect(panel()).toBeNull(), { timeout: 2_000 });
}

async function mount(extra?: () => unknown) {
  const view = render(() => (
    <div>
      <header data-bar class="bg-bg sticky top-0 z-30 h-14 border-b">
        <span>Cire</span>
      </header>
      <div class="flex items-center gap-4 p-6 pt-4">
        <button type="button">Before</button>
        <IconButton label="Copy message" variant="quiet" size="icon">
          <span aria-hidden="true">C</span>
        </IconButton>
        <IconButton label="Allow everyone" variant="quiet" size="icon">
          <span aria-hidden="true">A</span>
        </IconButton>
        <IconButton label="Deactivate" variant="quiet" size="icon" tipDisabled>
          <span aria-hidden="true">D</span>
        </IconButton>
        <button type="button" data-tip="RSVPs" aria-describedby="hint">
          <span aria-hidden="true">R</span>
          <span class="sr-only">RSVPs</span>
        </button>
        <TipNote text={NOTE}>
          <span>Opened</span>
        </TipNote>
        {extra?.() as never}
      </div>
      <p id="hint" class="p-6">
        The replies, by event.
      </p>
      <TipLayer />
    </div>
  ));
  await userEvent.hover(screen.getByText("The replies, by event."));
  await wait(SKIP_MS);
  return view;
}

const SKIP_MS = 350;
const OPEN_DELAY_MS = 300;

const control = (name: string) => screen.getByRole("button", { name });

interface Arrival {
  panel: HTMLElement;
  animations: string[];
  opacity: number;
}

function nextArrival(): Promise<Arrival> {
  return new Promise((resolve) => {
    const watch = new MutationObserver(() => {
      const shown = panel();
      if (!shown) return;
      watch.disconnect();
      resolve({
        panel: shown,
        animations: shown.getAnimations().map((a) => (a as CSSAnimation).animationName),
        opacity: Number(getComputedStyle(shown).opacity),
      });
    });
    watch.observe(document.body, { childList: true, subtree: true });
  });
}

function slowMotion() {
  const root = document.documentElement.style;
  root.setProperty("--motion-scale", "3");
  onTestFinished(() => {
    root.removeProperty("--motion-scale");
  });
}

describe("the page's one tooltip", () => {
  it("opens on a mouse hover only after its delay", async () => {
    await page.viewport(800, 600);
    await mount();
    await userEvent.hover(control("Copy message"));
    await wait(100);
    expect(panel()).toBeNull();
    const shown = await opened();
    expect(shown.textContent).toBe("Copy message");
  });

  it("opens at once on a second hover within the skip window", async () => {
    await page.viewport(800, 600);
    await mount();
    await userEvent.hover(control("Copy message"));
    await opened();
    await userEvent.hover(control("Allow everyone"));
    await frames();
    expect(panel()?.textContent).toBe("Allow everyone");
  });

  it("never opens for a hover that leaves before its delay", async () => {
    await page.viewport(800, 600);
    await mount();
    await userEvent.hover(control("Copy message"));
    await userEvent.hover(screen.getByText("The replies, by event."));
    await wait(OPEN_DELAY_MS * 2);
    expect(panel()).toBeNull();
  });

  it("keeps a pending or open tip while the pointer moves within its control", async () => {
    await page.viewport(800, 600);
    await mount();
    const copy = control("Copy message");
    const r = copy.getBoundingClientRect();
    const glyph = within(copy).getByText("C").getBoundingClientRect();
    expect(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)).toBe(
      within(copy).getByText("C"),
    );
    const page0 = document.body.getBoundingClientRect();
    await userEvent.hover(copy);
    const x = r.left + r.width / 2;
    const y = (r.top + glyph.top) / 2;
    expect(document.elementFromPoint(x, y)).toBe(copy);
    await userEvent.hover(document.body, { position: { x: x - page0.left, y: y - page0.top } });
    const shown = await opened();
    expect(shown.textContent).toBe("Copy message");

    await userEvent.hover(copy);
    await frames();
    expect(panel()).toBe(shown);
  });

  it("keeps a tip the keyboard opened while the pointer passes over its control and off", async () => {
    await page.viewport(800, 600);
    await mount();
    control("Before").focus();
    await userEvent.keyboard("{Tab}");
    const copy = control("Copy message");
    expect(document.activeElement).toBe(copy);
    const shown = await opened();
    await userEvent.hover(copy);
    await userEvent.hover(screen.getByText("The replies, by event."));
    await frames();
    expect(panel()).toBe(shown);
  });

  it("never opens for a touch", async () => {
    await page.viewport(800, 600);
    await mount();
    control("Copy message").dispatchEvent(
      new PointerEvent("pointerover", { pointerType: "touch", bubbles: true, isPrimary: true }),
    );
    await wait(600);
    expect(panel()).toBeNull();
  });

  it("opens at once on keyboard focus, and not on a focus a pointer press gave", async () => {
    await page.viewport(800, 600);
    await mount();
    control("Before").focus();
    await userEvent.keyboard("{Tab}");
    expect(document.activeElement).toBe(control("Copy message"));
    await frames();
    expect(panel()?.textContent).toBe("Copy message");

    control("Before").focus();
    await closed();
    const target = control("Allow everyone");
    target.dispatchEvent(
      new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true, isPrimary: true }),
    );
    target.focus();
    target.dispatchEvent(
      new PointerEvent("pointerup", { pointerType: "mouse", bubbles: true, isPrimary: true }),
    );
    await wait(100);
    expect(panel()).toBeNull();
  });

  it("shows the next control's tip when a script moves the focus on", async () => {
    await page.viewport(800, 600);
    await mount();
    control("Copy message").focus();
    await opened();
    control("Allow everyone").focus();
    await vi.waitFor(() => expect(panel()?.textContent).toBe("Allow everyone"));
    await frames();
    expect(document.querySelectorAll("[data-tip-panel]")).toHaveLength(1);
  });

  it("closes on Escape, on activation, on a press, on leaving and on blur", async () => {
    await page.viewport(800, 600);
    await mount();
    const copy = control("Copy message");

    copy.focus();
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();

    control("Before").focus();
    copy.focus();
    await opened();
    await userEvent.keyboard("{Enter}");
    await closed();

    control("Before").focus();
    copy.focus();
    await opened();
    control("Before").focus();
    await closed();

    await userEvent.hover(copy);
    await opened();
    await userEvent.unhover(copy);
    await closed();

    await userEvent.hover(copy);
    await opened();
    copy.dispatchEvent(
      new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true, isPrimary: true }),
    );
    await closed();
    expect(panel()).toBeNull();
  });

  it("stays open while the pointer crosses to its panel and rests there, and closes when it leaves both", async () => {
    await page.viewport(800, 600);
    await mount();
    const copy = control("Copy message");
    await userEvent.hover(copy);
    const shown = await opened();
    await frames();

    const c = copy.getBoundingClientRect();
    const p = shown.getBoundingClientRect();
    const page0 = document.body.getBoundingClientRect();
    expect(c.top - p.bottom).toBeGreaterThan(1);
    await userEvent.hover(document.body, {
      position: { x: c.left + c.width / 2 - page0.left, y: (p.bottom + c.top) / 2 - page0.top },
    });
    await frames();
    expect(panel()).toBe(shown);
    await userEvent.hover(shown);
    await frames();
    expect(panel()).toBe(shown);

    await userEvent.hover(screen.getByText("The replies, by event."));
    await closed();
  });

  it("keeps a long name with no break inside its panel", async () => {
    await page.viewport(800, 600);
    const name = "Eheschließungszeremoniegartengesellschaftsnachmittagsvorbereitung";
    await mount(() => (
      <IconButton label={`Delete ${name}`} variant="quiet" size="icon">
        <span aria-hidden="true">X</span>
      </IconButton>
    ));
    await userEvent.hover(control(`Delete ${name}`));
    const shown = await opened();
    await frames();
    expect(shown.textContent).toBe(`Delete ${name}`);
    expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
  });

  it("leaves no panel behind when its control goes", async () => {
    await page.viewport(800, 600);
    const [there, setThere] = createSignal(true);
    await mount(() => (
      <Show when={there()}>
        <IconButton label="Reactivate" variant="quiet" size="icon">
          <span aria-hidden="true">R</span>
        </IconButton>
      </Show>
    ));
    control("Reactivate").focus();
    await opened();
    setThere(false);
    flush();
    await closed();
    setThere(true);
    flush();
    await userEvent.hover(control("Reactivate"));
    await opened();
    setThere(false);
    await closed();
    expect(document.querySelectorAll("[data-tip-panel]")).toHaveLength(0);
  });

  it("draws one panel in <body>, above its control and over the sticky bar", async () => {
    await page.viewport(800, 600);
    const view = await mount();
    const copy = control("Copy message");
    copy.focus();
    const shown = await opened();
    await frames();
    expect(shown.getAttribute("role")).toBe("tooltip");
    expect(shown.getAttribute("aria-hidden")).toBe("true");
    const label = shown.getAttribute("aria-labelledby");
    expect(label === null || document.getElementById(label) !== null).toBe(true);
    shown.focus();
    expect(document.activeElement).toBe(copy);
    expect(view.container.contains(shown)).toBe(false);
    expect(document.body.contains(shown)).toBe(true);
    expect(document.querySelectorAll("[data-tip-panel]")).toHaveLength(1);
    const p = shown.getBoundingClientRect();
    const c = copy.getBoundingClientRect();
    expect(p.bottom).toBeLessThanOrEqual(c.top);
    expect(c.top - p.bottom).toBeLessThanOrEqual(8);
    const bar = document.querySelector("[data-bar]")!.getBoundingClientRect();
    expect(p.top).toBeLessThan(bar.bottom);
    shown.style.pointerEvents = "auto";
    for (let el: HTMLElement | null = shown; el; el = el.parentElement) {
      el.style.pointerEvents = "auto";
    }
    const hit = document.elementFromPoint(p.left + p.width / 2, p.top + 2);
    expect(hit !== null && shown.contains(hit)).toBe(true);
  });

  it("leaves in one frame with a transition running inside it", async () => {
    await page.viewport(800, 600);
    await mount();
    control("Copy message").focus();
    const shown = await opened();
    await Promise.all(shown.getAnimations().map((a) => a.finished));

    const slow = document.createElement("style");
    slow.textContent = "@layer utilities { .slow-fade { transition: opacity 10s linear; } }";
    document.head.append(slow);
    try {
      const inside = document.createElement("span");
      inside.className = "slow-fade";
      inside.style.display = "inline-block";
      inside.textContent = "·";
      shown.append(inside);
      void getComputedStyle(inside).opacity;
      inside.style.opacity = "0.5";
      expect(inside.getAnimations().length).toBeGreaterThan(0);

      await userEvent.keyboard("{Escape}");
      await new Promise(requestAnimationFrame);
      expect(shown.isConnected).toBe(false);
    } finally {
      slow.remove();
    }
  });

  it("shows nothing for a control whose tip is off, and keeps a trigger's own description", async () => {
    await page.viewport(800, 600);
    await mount();
    const off = control("Deactivate");
    off.focus();
    await userEvent.hover(off);
    await wait(600);
    expect(panel()).toBeNull();
    const tab = control("RSVPs");
    tab.focus();
    await opened();
    expect(tab.getAttribute("aria-describedby")).toBe("hint");
  });

  it("never flashes a panel for a tap, whose focus lands after the finger lifts", async () => {
    await page.viewport(800, 600);
    await mount();
    const target = control("Copy message");
    const touch = (type: string) =>
      target.dispatchEvent(
        new PointerEvent(type, { pointerType: "touch", bubbles: true, isPrimary: true }),
      );
    touch("pointerdown");
    touch("pointerup");
    await wait(20);
    target.focus();
    await frames();
    expect(panel()).toBeNull();
    target.click();
    await wait(50);
    expect(panel()).toBeNull();
  });

  it("cancels a pending open when the control is pressed first", async () => {
    await page.viewport(800, 600);
    await mount();
    const copy = control("Copy message");
    await userEvent.hover(copy);
    await wait(100);
    copy.dispatchEvent(
      new PointerEvent("pointerdown", { pointerType: "mouse", bubbles: true, isPrimary: true }),
    );
    await wait(500);
    expect(panel()).toBeNull();
  });

  it("leaves Escape for whatever else listens", async () => {
    await page.viewport(800, 600);
    await mount();
    let prevented: boolean | undefined;
    const later = (e: KeyboardEvent) => {
      if (e.key === "Escape") prevented = e.defaultPrevented;
    };
    window.addEventListener("keydown", later);
    try {
      control("Copy message").focus();
      await opened();
      await userEvent.keyboard("{Escape}");
      await closed();
      expect(prevented).toBe(false);
    } finally {
      window.removeEventListener("keydown", later);
    }
  });

  it("closes on the Escape that also closes a popover open before it mounted", async () => {
    await page.viewport(800, 600);
    render(() => (
      <div class="fixed right-4 bottom-4">
        <DatePicker label="Wedding date" value="2027-03-20" onChange={() => {}} />
      </div>
    ));
    await userEvent.click(screen.getByRole("button", { name: /^Wedding date/ }));
    const day = await screen.findByRole("gridcell", { name: /\b20 March 2027/ });
    await vi.waitFor(() => expect(document.activeElement).toBe(day));
    await mount();
    await userEvent.hover(control("Copy message"));
    await opened();

    await userEvent.keyboard("{Escape}");
    await closed();
    await vi.waitFor(() => expect(screen.queryByRole("grid")).toBeNull());
  });

  it("shows a note's explanation on hover", async () => {
    await page.viewport(800, 600);
    await mount();
    await userEvent.hover(screen.getByText("Opened"));
    const shown = await opened();
    expect(shown.textContent).toBe(NOTE);
  });

  it("pops in from its control after the pointer's delay, and at once by keyboard or in a run", async () => {
    slowMotion();
    await page.viewport(800, 600);
    await mount();
    const copy = control("Copy message");

    let arriving = nextArrival();
    await userEvent.hover(copy);
    const delayed = await arriving;
    expect(delayed.animations).toEqual(["menu-pop-in"]);
    expect(delayed.opacity).toBeLessThan(0.5);
    await frames();
    const origin = getComputedStyle(delayed.panel)
      .transformOrigin.split(" ")
      .map(Number.parseFloat);
    expect(origin[0]).toBeCloseTo(delayed.panel.offsetWidth / 2, 0);
    expect(origin[1]).toBeCloseTo(delayed.panel.offsetHeight, 0);
    await Promise.all(delayed.panel.getAnimations().map((a) => a.finished));
    expect(getComputedStyle(delayed.panel).opacity).toBe("1");

    arriving = nextArrival();
    await userEvent.hover(control("Allow everyone"));
    const next = await arriving;
    expect(next.panel.textContent).toBe("Allow everyone");
    expect(next.animations).toEqual([]);
    expect(next.opacity).toBe(1);

    await userEvent.hover(screen.getByText("The replies, by event."));
    await closed();
    await wait(SKIP_MS);
    control("Before").focus();
    arriving = nextArrival();
    await userEvent.keyboard("{Tab}");
    const focused = await arriving;
    expect(focused.panel.textContent).toBe("Copy message");
    expect(focused.animations).toEqual([]);
    expect(focused.opacity).toBe(1);
  });

  it("pops in from its edge nearest the control when it flips below for want of room", async () => {
    slowMotion();
    await page.viewport(800, 600);
    render(() => (
      <div>
        <IconButton label="Copy message" variant="quiet" size="icon">
          <span aria-hidden="true">C</span>
        </IconButton>
        <p class="p-6">Away from it</p>
        <TipLayer />
      </div>
    ));
    await userEvent.hover(screen.getByText("Away from it"));
    const copy = control("Copy message");

    const arriving = nextArrival();
    await userEvent.hover(copy);
    const delayed = await arriving;
    expect(delayed.animations).toEqual(["menu-pop-in"]);
    await frames();
    expect(delayed.panel.dataset.side).toBe("bottom");
    expect(delayed.panel.getBoundingClientRect().top).toBeGreaterThanOrEqual(
      copy.getBoundingClientRect().bottom,
    );
    const origin = getComputedStyle(delayed.panel)
      .transformOrigin.split(" ")
      .map(Number.parseFloat);
    expect(origin[0]).toBeCloseTo(delayed.panel.offsetWidth / 2, 0);
    expect(origin[1]).toBeCloseTo(0, 0);
  });

  it("shows a delayed tip at once under reduced motion, on no frame partway", async () => {
    slowMotion();
    await commands.emulateMedia({ reducedMotion: "reduce" });
    await page.viewport(800, 600);
    await mount();
    const arriving = nextArrival();
    await userEvent.hover(control("Copy message"));
    const { panel: shown } = await arriving;
    const inks: number[] = [];
    for (let i = 0; i < 12; i++) {
      await frames(1);
      inks.push(Number(getComputedStyle(shown).opacity));
    }
    expect(inks.filter((o) => o > 0.02 && o < 0.98)).toEqual([]);
    expect(inks.slice(3).every((o) => o === 1)).toBe(true);
    expect(getComputedStyle(shown).transform).toBe("none");
  });
});

interface AXNode {
  ignored: boolean;
  role?: { value: string };
  name?: { value: string };
  description?: { value: string };
}

interface Frame {
  frame: { id: string; url: string };
  childFrames?: Frame[];
}

async function accessibilityTree(): Promise<AXNode[]> {
  const session = cdp();
  const { frameTree } = (await session.send("Page.getFrameTree")) as { frameTree: Frame };
  const find = (node: Frame): Frame | undefined =>
    node.frame.url === location.href ? node : node.childFrames?.map(find).find(Boolean);
  const own = find(frameTree);
  if (!own) throw new Error(`no frame at ${location.href}`);
  const { nodes } = (await session.send("Accessibility.getFullAXTree", {
    frameId: own.frame.id,
  })) as { nodes: AXNode[] };
  return nodes;
}

function handedOver(nodes: AXNode[], explanation: string) {
  const texts = nodes.filter(
    (node) =>
      !node.ignored && node.role?.value === "StaticText" && node.name?.value === explanation,
  );
  const descriptions = nodes.filter((node) => node.description?.value === explanation);
  return [texts.length, descriptions.length];
}

type Rgb = [number, number, number];

function rgbOf(color: string): Rgb {
  const ctx = document.createElement("canvas").getContext("2d")!;
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  const d = ctx.getImageData(0, 0, 1, 1).data;
  return [d[0]!, d[1]!, d[2]!];
}

async function pixels(base64: string) {
  const image = new Image();
  image.src = `data:image/png;base64,${base64}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = image.width;
  canvas.height = image.height;
  const ctx = canvas.getContext("2d")!;
  ctx.drawImage(image, 0, 0);
  const data = ctx.getImageData(0, 0, image.width, image.height).data;
  const at = (x: number, y: number): Rgb => {
    const i = (y * image.width + x) * 4;
    return [data[i]!, data[i + 1]!, data[i + 2]!];
  };
  return { width: image.width, height: image.height, at };
}

const distance = (a: Rgb, b: Rgb) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

async function ringSides(badge: HTMLElement, line: HTMLElement) {
  const shot: unknown = await page.screenshot({ element: line, save: false, base64: true });
  const img = await pixels(typeof shot === "string" ? shot : (shot as { base64: string }).base64);
  const clip = line.getBoundingClientRect();
  const own = badge.getBoundingClientRect();
  const scale = img.width / clip.width;
  const ring = rgbOf(getComputedStyle(badge).outlineColor);
  const left = Math.round((own.left - clip.left) * scale);
  const right = Math.round((own.right - clip.left) * scale) - 1;
  const top = Math.round((own.top - clip.top) * scale);
  const bottom = Math.round((own.bottom - clip.top) * scale) - 1;
  const painted = (x: number, y: number) => distance(img.at(x, y), ring) < 48;
  const share = (points: [number, number][], across: [number, number]) =>
    points.filter(([x, y]) => painted(x, y) || painted(x + across[0], y + across[1])).length /
    points.length;
  const span = (from: number, to: number) =>
    Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i);
  return {
    inside: left >= 0 && top >= 0 && right < img.width && bottom < img.height,
    top: share(
      span(left + 2, right - 2).map((x) => [x, top]),
      [0, 1],
    ),
    bottom: share(
      span(left + 2, right - 2).map((x) => [x, bottom]),
      [0, -1],
    ),
    left: share(
      span(top + 2, bottom - 2).map((y) => [left, y]),
      [1, 0],
    ),
    right: share(
      span(top + 2, bottom - 2).map((y) => [right, y]),
      [-1, 0],
    ),
  };
}

const note = () => screen.getByRole("button", { name: "Opened", description: NOTE });

async function tabToNote() {
  control("RSVPs").focus();
  await userEvent.tab();
  expect(document.activeElement).toBe(note());
}

function inModal() {
  let dialog!: HTMLDialogElement;
  render(() => (
    <div>
      <dialog ref={dialog} class="p-6">
        <button type="button">Inside</button>
        <TipNote text={NOTE}>
          <span class="rounded-full border px-2">Opened</span>
        </TipNote>
      </dialog>
      <TipLayer />
    </div>
  ));
  dialog.showModal();
  return dialog;
}

describe("a note, from the keyboard", () => {
  it("is a tab stop named by its own words and described once by its explanation, shown at once", async () => {
    await page.viewport(800, 600);
    await mount();
    await tabToNote();
    const shown = await opened();
    expect(shown.textContent).toBe(NOTE);
    expect(shown.hasAttribute("data-delayed")).toBe(false);
    expect(handedOver(await accessibilityTree(), NOTE)).toEqual([0, 1]);
    await userEvent.tab();
    await closed();
  });

  it("takes Escape for itself when the keyboard opened it, and leaves it to others when the pointer did", async () => {
    await page.viewport(800, 600);
    await mount();
    const seen: boolean[] = [];
    const later = (e: KeyboardEvent) => {
      if (e.key === "Escape") seen.push(e.defaultPrevented);
    };
    window.addEventListener("keydown", later);
    try {
      await tabToNote();
      await opened();
      await userEvent.keyboard("{Escape}");
      await closed();
      expect(document.activeElement).toBe(note());
      await userEvent.keyboard("{Escape}");

      control("Before").focus();
      await wait(SKIP_MS);
      await userEvent.hover(screen.getByText("Opened"));
      await opened();
      await userEvent.keyboard("{Escape}");
      await closed();
      expect(seen).toEqual([true, false, false]);
    } finally {
      window.removeEventListener("keydown", later);
    }
  });

  it("closes a tip the keyboard opened inside a modal and leaves the modal open for a second Escape", async () => {
    await page.viewport(800, 600);
    const dialog = inModal();
    screen.getByRole("button", { name: "Inside" }).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(note());
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(dialog.open).toBe(true);
    expect(document.activeElement).toBe(note());
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(dialog.open).toBe(false));
  });

  it("closes a tip the pointer opened inside a modal and leaves the modal open", async () => {
    await page.viewport(800, 600);
    const dialog = inModal();
    await userEvent.hover(screen.getByText("Opened"));
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(dialog.open).toBe(true);
  });

  it("closes a tip the pointer opened inside a popover and leaves the popover open for a second Escape", async () => {
    await page.viewport(800, 600);
    render(() => (
      <div class="p-6">
        <Popover>
          <PopoverTrigger>Open the panel</PopoverTrigger>
          <PopoverContent>
            <TipNote text={NOTE}>
              <span class="rounded-full border px-2">Opened</span>
            </TipNote>
          </PopoverContent>
        </Popover>
        <TipLayer />
      </div>
    ));
    screen.getByRole("button", { name: "Open the panel" }).focus();
    await userEvent.keyboard("{Enter}");
    const popover = await vi.waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-slot="popover-content"]');
      if (!found) throw new Error("no popover");
      return found;
    });
    await userEvent.hover(screen.getByText("Opened"));
    await opened();
    await userEvent.keyboard("{Escape}");
    await closed();
    await wait(100);
    expect(popover.isConnected).toBe(true);
    await userEvent.keyboard("{Escape}");
    await vi.waitFor(() => expect(popover.isConnected).toBe(false), { timeout: 2000 });
  });

  it("rings the note itself when its child is bare text", async () => {
    await page.viewport(800, 600);
    render(() => (
      <div class="p-6">
        <button type="button">Before</button>
        <TipNote text={NOTE}>Opened</TipNote>
        <TipLayer />
      </div>
    ));
    screen.getByRole("button", { name: "Before" }).focus();
    await userEvent.tab();
    expect(document.activeElement).toBe(note());
    const ring = getComputedStyle(note());
    expect([ring.outlineStyle, ring.outlineWidth, ring.outlineOffset]).toEqual([
      "solid",
      "2px",
      "-2px",
    ]);
  });

  it.each(["light", "dark"] as const)(
    "rings a focused note inside its own edge, unclipped by a line that hides its overflow, and not on a press, in the %s theme",
    async (theme) => {
      document.documentElement.dataset.theme = theme;
      onTestFinished(() => {
        delete document.documentElement.dataset.theme;
      });
      await page.viewport(800, 600);
      render(() => (
        <div class="p-6">
          <button type="button">Before</button>
          <span data-line class="block w-60 overflow-hidden whitespace-nowrap">
            <TipNote text={NOTE}>
              <span class="border px-2 py-0.5">Opened</span>
            </TipNote>
          </span>
          <TipLayer />
        </div>
      ));
      const badge = screen.getByText("Opened");
      const line = document.querySelector<HTMLElement>("[data-line]")!;
      expect(getComputedStyle(line).overflow).toBe("hidden");
      screen.getByRole("button", { name: "Before" }).focus();
      await userEvent.tab();
      expect(document.activeElement).toBe(note());
      const ring = getComputedStyle(badge);
      const probe = document.createElement("span");
      probe.style.color = "var(--focus)";
      document.body.append(probe);
      const focus = getComputedStyle(probe).color;
      probe.remove();
      expect([ring.outlineStyle, ring.outlineWidth, ring.outlineOffset, ring.outlineColor]).toEqual(
        ["solid", "2px", "-2px", focus],
      );
      expect(getComputedStyle(note()).outlineStyle).toBe("none");
      await new Promise(requestAnimationFrame);
      expect(await ringSides(badge, line)).toEqual({
        inside: true,
        top: expect.toSatisfy((n: number) => n >= 0.9),
        bottom: expect.toSatisfy((n: number) => n >= 0.9),
        left: expect.toSatisfy((n: number) => n >= 0.9),
        right: expect.toSatisfy((n: number) => n >= 0.9),
      });
      await page.screenshot({
        path: `__screenshots__/ActionTip.browser.test.tsx/note-focus-${theme}.png`,
        element: line,
      });

      screen.getByRole("button", { name: "Before" }).focus();
      await closed();
      await userEvent.click(badge);
      expect(document.activeElement).toBe(note());
      expect(getComputedStyle(badge).outlineStyle).toBe("none");
    },
  );
});
